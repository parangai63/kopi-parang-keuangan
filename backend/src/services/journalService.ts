import { Prisma } from "@prisma/client";
import prisma from "../prismaClient";
import { SessionUser } from "../middleware/auth";
import { partyAccountKind } from "../engine/partyBalance";
import { LedgerEntry } from "../engine/types";
import { badRequest, notFound } from "../utils/httpError";
import { fromISODate, monthOf, todayJakarta, toISODate } from "../utils/dates";
import { parseAmount, toNum0 } from "../utils/money";
import { expectsReceipt, hasReceipt, parseReceiptPhoto } from "../utils/receipt";
import { assertDateOpen, getActiveSettings } from "./settingsService";
import { computeLedger, loadEngineInput } from "./ledgerService";
import { cashBalanceAt } from "../engine/cashBalance";
import { partyRemaining } from "./partyBalanceService";
import { logAudit } from "./auditService";
import { rentPerMonth } from "../engine/rent";

export interface JournalFilters {
  q?: string;
  month?: number;
  account?: string;
  event?: string;
  kind?: "UMUM" | "AUTO";
  /** hanya pengeluaran yang belum ada notanya */
  missingReceipt?: boolean;
  page?: number;
  pageSize?: number;
}

/** Id jurnal yang punya foto nota (tanpa memuat gambarnya). */
export async function journalIdsWithPhoto(): Promise<Set<number>> {
  const rows = await prisma.journalReceipt.findMany({ select: { entryId: true } });
  return new Set(rows.map((r) => r.entryId));
}

/** Pengeluaran UMUM mulai batas nota wajib (0 = semua nominal) yang belum punya nomor nota maupun foto nota. */
export async function missingReceiptTest(limit: number, withPhoto?: Set<number>): Promise<(j: LedgerEntry) => boolean> {
  const accounts = await prisma.account.findMany({ select: { name: true, code: true, group: true, cashCategory: true } });
  const photos = withPhoto ?? await journalIdsWithPhoto();
  const byName = new Map(accounts.map((a) => [a.name, a]));
  return (j) => {
    const debit = byName.get(j.debit), credit = byName.get(j.credit);
    return j.kind === "UMUM" && j.amount >= limit && !hasReceipt(j.receiptNo) && !(j.id && photos.has(j.id))
      && !!debit && !!credit && expectsReceipt(debit, credit);
  };
}

async function rentForQuickPay() {
  const s = await getActiveSettings();
  if (s.rentAnnual <= 0n || s.rentStartMonth < 1 || !s.rentPartyId) return null;
  return { monthly: rentPerMonth(toNum0(s.rentAnnual)), partyId: s.rentPartyId };
}

/** Daftar jurnal = jurnal UMUM dari database + jurnal sistem yang dihitung ulang mesin. */
export async function listJournal(f: JournalFilters) {
  const { result } = await computeLedger();
  const receiptRequiredFrom = toNum0((await getActiveSettings()).receiptRequiredFrom);
  const withPhoto = await journalIdsWithPhoto();
  const isMissing = await missingReceiptTest(receiptRequiredFrom, withPhoto);
  let rows: LedgerEntry[] = result.manualJournal.concat(result.autoJournal).filter((j) => j.year === result.year);
  if (f.month) rows = rows.filter((j) => j.month === f.month);
  if (f.account) rows = rows.filter((j) => j.debit === f.account || j.credit === f.account);
  if (f.event) rows = rows.filter((j) => j.event === f.event);
  if (f.kind) rows = rows.filter((j) => (f.kind === "UMUM" ? j.kind === "UMUM" : j.kind !== "UMUM"));
  if (f.missingReceipt) rows = rows.filter(isMissing);
  if (f.q) {
    const q = f.q.toLowerCase();
    rows = rows.filter((j) => `${j.description} ${j.voucherNo} ${j.party} ${j.receiptNo}`.toLowerCase().includes(q));
  }
  rows.sort(
    (a, b) =>
      b.date.localeCompare(a.date) ||
      Number(a.kind === "UMUM") - Number(b.kind === "UMUM") ||
      b.voucherNo.localeCompare(a.voucherNo),
  );
  const pageSize = Math.min(Math.max(f.pageSize ?? 50, 1), 500);
  const page = Math.max(f.page ?? 1, 1);
  return {
    total: rows.length,
    totalAmount: rows.reduce((s, j) => s + j.amount, 0),
    page,
    pageSize,
    receiptRequiredFrom,
    // Untuk tombol cepat "Bayar sewa": nominal per bulan dan pemilik tempat.
    rent: await rentForQuickPay(),
    rows: rows.slice((page - 1) * pageSize, page * pageSize).map((j) => ({ ...j, missingReceipt: isMissing(j), hasPhoto: !!j.id && withPhoto.has(j.id) })),
  };
}

export interface JournalInput {
  date?: string;
  debitAccountId?: number;
  creditAccountId?: number;
  amount?: unknown;
  description?: string;
  receiptNo?: string;
  dueDate?: string | null;
  eventId?: number | null;
  partyId?: number | null;
  /**
   * Jurnal multi-baris (K4): sebagian nominal dari/ke akun lain di SATU sisi. Akun utama di sisi itu mendapat sisanya.
   * Mis. gaji 3 jt: debet Beban Gaji, kredit Kas Tunai, split kredit Piutang Lainnya 500 rb → Kas Tunai 2,5 jt.
   */
  splits?: { side?: "D" | "K"; accountId?: number; amount?: unknown }[] | null;
  /** foto nota: undefined = tidak diubah, null/"" = dihapus, data URL = foto baru */
  receiptPhoto?: string | null;
}

type Line = { accountId: number; debit: bigint; credit: bigint };

/** Jurnal umum yang dibuat dari Aset Tetap: hanya boleh diubah/dibatalkan lewat asetnya. */
export const ASSET_SOURCE = "fixed_asset";
/** Jurnal gaji yang dibuat saat gaji disetujui: hanya berubah lewat menu Gaji. */
export const PAYROLL_SOURCE = "payroll";

/** `hasPhoto` = jurnal yang diedit sudah punya foto nota (dipakai bila form tidak mengirim foto baru). */
export async function validate(input: JournalInput, hasPhoto = false) {
  const s = await getActiveSettings();
  if (!input.date) throw badRequest("Tanggal wajib diisi.");
  const date = fromISODate(input.date);
  assertDateOpen(s, input.date);
  const debitId = Number(input.debitAccountId);
  const creditId = Number(input.creditAccountId);
  if (!debitId || !creditId) throw badRequest("Pilih akun debet dan akun kredit.");
  if (debitId === creditId) throw badRequest("Akun debet dan akun kredit tidak boleh sama.");
  const amount = parseAmount(input.amount, "Nominal", { positive: true })!;
  const receiptPhoto = parseReceiptPhoto(input.receiptPhoto, badRequest);
  const photoAfter = receiptPhoto === undefined ? hasPhoto : receiptPhoto !== null;

  const rawSplits = (input.splits ?? []).filter((x) => x && (x.accountId || x.amount));
  if (rawSplits.length > 8) throw badRequest("Paling banyak 8 baris tambahan.");
  const side = rawSplits[0]?.side;
  if (rawSplits.length && (side !== "D" && side !== "K" || rawSplits.some((x) => x.side !== side))) {
    throw badRequest("Baris tambahan hanya boleh di satu sisi (semua debet atau semua kredit).");
  }
  const splits = rawSplits.map((x, i) => {
    const accountId = Number(x.accountId);
    if (!accountId) throw badRequest(`Pilih akun di baris tambahan ke-${i + 1}.`);
    return { accountId, amount: parseAmount(x.amount, `Nominal baris tambahan ke-${i + 1}`, { positive: true })! };
  });
  const splitTotal = splits.reduce((n, x) => n + x.amount, 0n);
  if (splits.length && splitTotal >= amount) throw badRequest("Jumlah baris tambahan harus lebih kecil dari nominal total, supaya akun utama tetap mendapat sisanya.");
  const mainId = side === "D" ? debitId : creditId, otherId = side === "D" ? creditId : debitId;
  const ids = splits.map((x) => x.accountId);
  if (new Set([mainId, ...ids]).size !== ids.length + 1) throw badRequest("Akun di baris tambahan tidak boleh sama dengan akun lain di sisi yang sama.");
  if (ids.includes(otherId)) throw badRequest("Akun yang sama tidak boleh di sisi debet dan kredit sekaligus.");

  const accounts = await prisma.account.findMany({ where: { id: { in: [debitId, creditId, ...ids] }, isActive: true } });
  if (accounts.length !== 2 + ids.length) throw badRequest("Akun tidak ditemukan atau tidak aktif.");
  const byId = (id: number) => accounts.find((a) => a.id === id)!;
  const lines: Line[] = side
    ? [
      { accountId: otherId, debit: side === "K" ? amount : 0n, credit: side === "D" ? amount : 0n },
      ...[{ accountId: mainId, amount: amount - splitTotal }, ...splits].map((x) => ({
        accountId: x.accountId, debit: side === "D" ? x.amount : 0n, credit: side === "K" ? x.amount : 0n,
      })),
    ]
    : [{ accountId: debitId, debit: amount, credit: 0n }, { accountId: creditId, debit: 0n, credit: amount }];
  // Pasangan debet–kredit seperti yang dibaca mesin (lihat utils/journalPairs.ts).
  const pairs = lines.filter((l) => (side === "D" ? l.debit : l.credit) > 0n).map((l) => side === "D"
    ? { debit: byId(l.accountId), credit: byId(otherId) }
    : { debit: byId(side ? otherId : debitId), credit: byId(l.accountId) });

  const description = (input.description ?? "").trim();
  if (!description) throw badRequest("Isi keterangan agar transaksi mudah dicari nanti.");
  const limit = s.receiptRequiredFrom;
  if (limit > 0n && amount >= limit && pairs.some((p) => expectsReceipt(p.debit, p.credit)) && !hasReceipt(input.receiptNo) && !photoAfter) {
    throw badRequest(`Pengeluaran mulai Rp ${toNum0(limit).toLocaleString("id-ID")} wajib ada nomor nota atau foto nota. Kalau memang tidak ada, tulis "tanpa nota" dan alasannya.`);
  }
  // Jatuh tempo hanya bermakna bila jurnal ini menambah utang/piutang per pihak.
  const addsDebt = pairs.some((p) => partyAccountKind(p.credit) === "UTANG" || partyAccountKind(p.debit) === "PIUTANG");
  const dueDate = addsDebt && input.dueDate ? fromISODate(input.dueDate) : null;
  if (dueDate && dueDate < date) throw badRequest("Jatuh tempo tidak boleh sebelum tanggal transaksi.");
  // Utang/piutang tanpa pihak tidak bisa ditagih atau dilunasi per orang (Utang PBJT dikecualikan).
  const partyAccount = pairs.flatMap((p) => [p.debit, p.credit]).find((a) => partyAccountKind(a));
  const partyId = input.partyId ? Number(input.partyId) : null;
  if (partyAccount && !partyId) {
    throw badRequest(`Pilih pihak untuk ${partyAccountKind(partyAccount) === "UTANG" ? "utang" : "piutang"} ini (akun ${partyAccount.name}).`);
  }
  if (partyId && !(await prisma.party.findFirst({ where: { id: partyId, isActive: true } }))) {
    throw badRequest("Pihak tidak ditemukan atau tidak aktif.");
  }
  return {
    dueDate, date, debitId, creditId, amount, description, lines, pairs, receiptPhoto,
    receiptNo: input.receiptNo?.trim() || null,
    eventId: input.eventId ? Number(input.eventId) : null,
    partyId,
  };
}

async function nextVoucherNo(tx: Prisma.TransactionClient): Promise<string> {
  const rows = await tx.$queryRaw<{ max: number | null }[]>`
    SELECT MAX(CAST(SUBSTRING(voucher_no FROM 4) AS INTEGER)) AS max
    FROM journal_entries WHERE voucher_no ~ '^JU-[0-9]+$'`;
  const next = (rows[0]?.max ?? 0) + 1;
  return `JU-${String(next).padStart(4, "0")}`;
}

const include = { lines: { include: { account: true } }, event: true, party: true } as const;

export async function createJournal(user: SessionUser, input: JournalInput) {
  return (await createJournals(user, [input]))[0];
}

/** Beberapa jurnal dari satu kejadian (mis. gaji + potongan bon): tersimpan semua atau tidak sama sekali. */
export async function createJournals(user: SessionUser, inputs: JournalInput[]) {
  if (!Array.isArray(inputs) || !inputs.length || inputs.length > 10) throw badRequest("Kirim 1 sampai 10 jurnal.");
  const valid: Awaited<ReturnType<typeof validate>>[] = [];
  for (const input of inputs) valid.push(await validate(input ?? {}));
  // Retry kecil jika dua admin menyimpan bersamaan dan nomor bukti bentrok (unique).
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await prisma.$transaction(async (tx) => {
        const saved: { id: number; voucherNo: string }[] = [];
        for (const v of valid) saved.push(await insertJournal(tx, user, v));
        return saved;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002" && attempt < 2) continue;
      throw err;
    }
  }
  throw new Error("Gagal membuat nomor bukti.");
}

export type ValidJournal = Awaited<ReturnType<typeof validate>>;

/** Simpan satu jurnal umum yang sudah divalidasi, di dalam transaksi pemanggil. */
export async function insertJournal(
  tx: Prisma.TransactionClient, user: SessionUser, v: ValidJournal, source?: { type: string; ref: string },
) {
  const voucherNo = await nextVoucherNo(tx);
  const entry = await tx.journalEntry.create({
    data: {
      voucherNo, date: v.date, description: v.description, receiptNo: v.receiptNo, dueDate: v.dueDate, kind: "UMUM",
      eventId: v.eventId, partyId: v.partyId, createdById: user.id, updatedById: user.id,
      sourceType: source?.type ?? null, sourceRef: source?.ref ?? null,
      lines: { create: v.lines },
    },
    include,
  });
  await logAudit(tx, { userId: user.id, tableName: "journal_entries", recordId: entry.id, action: "CREATE", after: entry });
  await savePhoto(tx, user, entry.id, v.receiptPhoto);
  return { id: entry.id, voucherNo };
}

/** Ganti isi jurnal umum yang sudah divalidasi, di dalam transaksi pemanggil. */
export async function replaceJournal(tx: Prisma.TransactionClient, user: SessionUser, id: number, v: ValidJournal) {
  const existing = await tx.journalEntry.findUniqueOrThrow({ where: { id }, include });
  await tx.journalLine.deleteMany({ where: { entryId: id } });
  const entry = await tx.journalEntry.update({
    where: { id },
    data: {
      date: v.date, description: v.description, receiptNo: v.receiptNo, dueDate: v.dueDate, eventId: v.eventId, partyId: v.partyId,
      updatedById: user.id,
      lines: { create: v.lines },
    },
    include,
  });
  await logAudit(tx, { userId: user.id, tableName: "journal_entries", recordId: id, action: "UPDATE", before: existing, after: entry });
  await savePhoto(tx, user, id, v.receiptPhoto);
  return { id, voucherNo: entry.voucherNo };
}

/** Simpan/ganti/hapus foto nota. Audit mencatat ukurannya saja, bukan isi gambarnya. */
async function savePhoto(tx: Prisma.TransactionClient, user: SessionUser, entryId: number, photo: string | null | undefined) {
  if (photo === undefined) return;
  const before = await tx.journalReceipt.findUnique({ where: { entryId }, select: { entryId: true, image: true } });
  const size = (s?: string) => (s ? { entryId, bytes: Math.round((s.length * 3) / 4) } : undefined);
  if (photo === null) {
    if (!before) return;
    await tx.journalReceipt.delete({ where: { entryId } });
    await logAudit(tx, { userId: user.id, tableName: "journal_receipts", recordId: entryId, action: "VOID", before: size(before.image) });
    return;
  }
  if (before?.image === photo) return;
  await tx.journalReceipt.upsert({
    where: { entryId }, create: { entryId, image: photo, updatedById: user.id }, update: { image: photo, updatedById: user.id },
  });
  await logAudit(tx, {
    userId: user.id, tableName: "journal_receipts", recordId: entryId, action: before ? "UPDATE" : "CREATE",
    before: size(before?.image), after: size(photo),
  });
}

/** Gambar foto nota satu jurnal (dimuat terpisah dari daftar). */
export async function getJournalPhoto(id: number) {
  const r = await prisma.journalReceipt.findUnique({ where: { entryId: id } });
  if (!r) throw notFound("Jurnal ini belum punya foto nota.");
  return { image: r.image, updatedAt: r.updatedAt };
}

const fromSource = (e: { sourceType: string | null }, verb: string) => {
  if (e.sourceType === ASSET_SOURCE) throw badRequest(`Jurnal ini dibuat dari menu Aset Tetap. ${verb} lewat menu Aset Tetap.`);
  if (e.sourceType === PAYROLL_SOURCE) throw badRequest("Jurnal ini dibuat dari menu Gaji. Owner bisa membatalkan persetujuan gajinya di sana.");
};

export async function updateJournal(user: SessionUser, id: number, input: JournalInput) {
  const s = await getActiveSettings();
  const existing = await prisma.journalEntry.findUnique({ where: { id }, include });
  if (!existing || existing.voidedAt) throw notFound("Jurnal tidak ditemukan.");
  if (existing.kind !== "UMUM") throw badRequest("Jurnal sistem tidak bisa diedit manual.");
  fromSource(existing, "Ubah pembelian aset");
  assertDateOpen(s, toISODate(existing.date));
  const hasPhoto = !!(await prisma.journalReceipt.findUnique({ where: { entryId: id }, select: { entryId: true } }));
  const v = await validate(input, hasPhoto);
  return prisma.$transaction((tx) => replaceJournal(tx, user, id, v));
}

/** Hapus = soft delete (voided_at). Hanya owner. */
export async function voidJournal(user: SessionUser, id: number) {
  const s = await getActiveSettings();
  const existing = await prisma.journalEntry.findUnique({ where: { id }, include });
  if (!existing || existing.voidedAt) throw notFound("Jurnal tidak ditemukan.");
  if (existing.kind !== "UMUM") throw badRequest("Jurnal sistem tidak bisa dibatalkan manual.");
  fromSource(existing, "Batalkan asetnya");
  assertDateOpen(s, toISODate(existing.date));
  await prisma.$transaction(async (tx) => {
    const entry = await tx.journalEntry.update({ where: { id }, data: { voidedAt: new Date(), voidedById: user.id } });
    await logAudit(tx, { userId: user.id, tableName: "journal_entries", recordId: id, action: "VOID", before: existing, after: entry });
  });
  return { id, voucherNo: existing.voucherNo };
}

export async function getJournal(id: number) {
  const e = await prisma.journalEntry.findUnique({ where: { id }, include });
  if (!e || e.voidedAt) throw notFound("Jurnal tidak ditemukan.");
  const lines = [...e.lines].sort((a, b) => a.id - b.id);
  const debits = lines.filter((l) => l.debit > 0n), credits = lines.filter((l) => l.credit > 0n);
  // Sisi yang punya lebih dari satu baris: baris pertama = akun utama, sisanya baris tambahan.
  const side = debits.length > 1 ? "D" : credits.length > 1 ? "K" : null;
  const multi = side === "D" ? debits : credits;
  return {
    id: e.id, voucherNo: e.voucherNo, date: toISODate(e.date), month: monthOf(toISODate(e.date)),
    debitAccountId: debits[0].accountId, creditAccountId: credits[0].accountId,
    amount: toNum0(debits.reduce((n, l) => n + l.debit, 0n)),
    hasPhoto: !!(await prisma.journalReceipt.findUnique({ where: { entryId: id }, select: { entryId: true } })),
    splits: side ? multi.slice(1).map((l) => ({ side, accountId: l.accountId, amount: toNum0(side === "D" ? l.debit : l.credit) })) : [],
    description: e.description, receiptNo: e.receiptNo, dueDate: e.dueDate ? toISODate(e.dueDate) : null, eventId: e.eventId, partyId: e.partyId,
  };
}

/**
 * Peringatan sebelum menyimpan (tidak memblokir): tanggal setelah hari ini, kas menjadi minus, dan
 * pelunasan yang melebihi sisa utang/piutang pihak itu. Validasi wajib tetap memakai validate().
 */
export async function precheckJournal(input: JournalInput, editId?: number) {
  // Nota/foto wajib diperiksa saat menyimpan; foto tidak dikirim ke sini.
  const v = await validate(input, true);
  const date = toISODate(v.date);
  const warnings: string[] = [];
  const rp = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;
  if (date > todayJakarta()) warnings.push(`Tanggal ${date} belum terjadi (hari ini ${todayJakarta()}).`);
  // Jurnal multi-baris: setiap akun diperiksa dengan nominal barisnya sendiri.
  const accounts = new Map(v.pairs.flatMap((p) => [p.debit, p.credit]).map((a) => [a.id, a]));
  const rows = v.lines.map((l) => ({ account: accounts.get(l.accountId)!, debit: toNum0(l.debit), credit: toNum0(l.credit) }));
  const cashOut = rows.filter((r) => r.credit > 0 && r.account.cashCategory === "KAS");
  if (cashOut.length) {
    const engineInput = await loadEngineInput(prisma, await getActiveSettings());
    if (editId) engineInput.journal = engineInput.journal.filter((j) => j.id !== editId);
    for (const { account, credit: amount } of cashOut) {
      const saldo = cashBalanceAt(engineInput, account.name, date).balance;
      if (saldo - amount < 0) warnings.push(`Saldo ${account.name} per ${date} ${rp(saldo)}; setelah transaksi ini menjadi ${rp(saldo - amount)}.`);
    }
  }
  // Pelunasan: Dr akun utang (membayar) atau Cr akun piutang (menerima).
  const settles = rows.filter((r) => partyAccountKind(r.account) === (r.debit > 0 ? "UTANG" : "PIUTANG"));
  if (settles.length && v.partyId) {
    const party = await prisma.party.findUniqueOrThrow({ where: { id: v.partyId } });
    for (const { account, debit, credit } of settles) {
      const amount = debit || credit;
      const sisa = await partyRemaining(account.name, party.name, date, editId);
      if (amount > sisa) warnings.push(`Sisa ${account.name} atas nama ${party.name} per ${date} hanya ${rp(sisa)}; pembayaran ${rp(amount)} membuat lebih bayar ${rp(amount - sisa)}.`);
    }
  }
  return { warnings };
}
