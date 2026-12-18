import { Prisma } from "@prisma/client";
import prisma from "../prismaClient";
import { SessionUser } from "../middleware/auth";
import { partyAccountKind } from "../engine/partyBalance";
import { LedgerEntry } from "../engine/types";
import { badRequest, notFound } from "../utils/httpError";
import { fromISODate, monthOf, todayJakarta, toISODate } from "../utils/dates";
import { parseAmount, toNum0 } from "../utils/money";
import { expectsReceipt, hasReceipt } from "../utils/receipt";
import { assertDateOpen, getActiveSettings } from "./settingsService";
import { computeLedger, loadEngineInput } from "./ledgerService";
import { cashBalanceAt } from "../engine/cashBalance";
import { partyRemaining } from "./partyBalanceService";
import { logAudit } from "./auditService";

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

/** Pengeluaran UMUM mulai batas nota wajib (0 = semua nominal) yang nomor notanya kosong. */
export async function missingReceiptTest(limit: number): Promise<(j: LedgerEntry) => boolean> {
  const accounts = await prisma.account.findMany({ select: { name: true, code: true, group: true, cashCategory: true } });
  const byName = new Map(accounts.map((a) => [a.name, a]));
  return (j) => {
    const debit = byName.get(j.debit), credit = byName.get(j.credit);
    return j.kind === "UMUM" && j.amount >= limit && !hasReceipt(j.receiptNo) && !!debit && !!credit && expectsReceipt(debit, credit);
  };
}

/** Daftar jurnal = jurnal UMUM dari database + jurnal sistem yang dihitung ulang mesin. */
export async function listJournal(f: JournalFilters) {
  const { result } = await computeLedger();
  const receiptRequiredFrom = toNum0((await getActiveSettings()).receiptRequiredFrom);
  const isMissing = await missingReceiptTest(receiptRequiredFrom);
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
    rows: rows.slice((page - 1) * pageSize, page * pageSize).map((j) => ({ ...j, missingReceipt: isMissing(j) })),
  };
}

interface JournalInput {
  date?: string;
  debitAccountId?: number;
  creditAccountId?: number;
  amount?: unknown;
  description?: string;
  receiptNo?: string;
  dueDate?: string | null;
  eventId?: number | null;
  partyId?: number | null;
}

async function validate(input: JournalInput) {
  const s = await getActiveSettings();
  if (!input.date) throw badRequest("Tanggal wajib diisi.");
  const date = fromISODate(input.date);
  assertDateOpen(s, input.date);
  const debitId = Number(input.debitAccountId);
  const creditId = Number(input.creditAccountId);
  if (!debitId || !creditId) throw badRequest("Pilih akun debet dan akun kredit.");
  if (debitId === creditId) throw badRequest("Akun debet dan akun kredit tidak boleh sama.");
  const accounts = await prisma.account.findMany({ where: { id: { in: [debitId, creditId] }, isActive: true } });
  if (accounts.length !== 2) throw badRequest("Akun tidak ditemukan atau tidak aktif.");
  const amount = parseAmount(input.amount, "Nominal", { positive: true })!;
  const description = (input.description ?? "").trim();
  if (!description) throw badRequest("Isi keterangan agar transaksi mudah dicari nanti.");
  const limit = s.receiptRequiredFrom;
  const debit = accounts.find((a) => a.id === debitId)!, credit = accounts.find((a) => a.id === creditId)!;
  if (limit > 0n && amount >= limit && expectsReceipt(debit, credit) && !hasReceipt(input.receiptNo)) {
    throw badRequest(`Pengeluaran mulai Rp ${toNum0(limit).toLocaleString("id-ID")} wajib diisi nomor notanya. Kalau memang tidak ada, tulis "tanpa nota" dan alasannya.`);
  }
  // Jatuh tempo hanya bermakna bila jurnal ini menambah utang/piutang per pihak.
  const addsDebt = partyAccountKind(credit) === "UTANG" || partyAccountKind(debit) === "PIUTANG";
  const dueDate = addsDebt && input.dueDate ? fromISODate(input.dueDate) : null;
  if (dueDate && dueDate < date) throw badRequest("Jatuh tempo tidak boleh sebelum tanggal transaksi.");
  // Utang/piutang tanpa pihak tidak bisa ditagih atau dilunasi per orang (Utang PBJT dikecualikan).
  const partyAccount = [debit, credit].find((a) => partyAccountKind(a));
  const partyId = input.partyId ? Number(input.partyId) : null;
  if (partyAccount && !partyId) {
    throw badRequest(`Pilih pihak untuk ${partyAccountKind(partyAccount) === "UTANG" ? "utang" : "piutang"} ini (akun ${partyAccount.name}).`);
  }
  if (partyId && !(await prisma.party.findFirst({ where: { id: partyId, isActive: true } }))) {
    throw badRequest("Pihak tidak ditemukan atau tidak aktif.");
  }
  return {
    dueDate, date, debitId, creditId, amount, description,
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
        for (const v of valid) {
          const voucherNo = await nextVoucherNo(tx);
          const entry = await tx.journalEntry.create({
            data: {
              voucherNo, date: v.date, description: v.description, receiptNo: v.receiptNo, dueDate: v.dueDate, kind: "UMUM",
              eventId: v.eventId, partyId: v.partyId, createdById: user.id, updatedById: user.id,
              lines: {
                create: [
                  { accountId: v.debitId, debit: v.amount, credit: 0n },
                  { accountId: v.creditId, debit: 0n, credit: v.amount },
                ],
              },
            },
            include,
          });
          await logAudit(tx, { userId: user.id, tableName: "journal_entries", recordId: entry.id, action: "CREATE", after: entry });
          saved.push({ id: entry.id, voucherNo });
        }
        return saved;
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002" && attempt < 2) continue;
      throw err;
    }
  }
  throw new Error("Gagal membuat nomor bukti.");
}

export async function updateJournal(user: SessionUser, id: number, input: JournalInput) {
  const s = await getActiveSettings();
  const existing = await prisma.journalEntry.findUnique({ where: { id }, include });
  if (!existing || existing.voidedAt) throw notFound("Jurnal tidak ditemukan.");
  if (existing.kind !== "UMUM") throw badRequest("Jurnal sistem tidak bisa diedit manual.");
  assertDateOpen(s, toISODate(existing.date));
  const v = await validate(input);
  return prisma.$transaction(async (tx) => {
    await tx.journalLine.deleteMany({ where: { entryId: id } });
    const entry = await tx.journalEntry.update({
      where: { id },
      data: {
        date: v.date, description: v.description, receiptNo: v.receiptNo, dueDate: v.dueDate, eventId: v.eventId, partyId: v.partyId,
        updatedById: user.id,
        lines: {
          create: [
            { accountId: v.debitId, debit: v.amount, credit: 0n },
            { accountId: v.creditId, debit: 0n, credit: v.amount },
          ],
        },
      },
      include,
    });
    await logAudit(tx, { userId: user.id, tableName: "journal_entries", recordId: id, action: "UPDATE", before: existing, after: entry });
    return { id, voucherNo: entry.voucherNo };
  });
}

/** Hapus = soft delete (voided_at). Hanya owner. */
export async function voidJournal(user: SessionUser, id: number) {
  const s = await getActiveSettings();
  const existing = await prisma.journalEntry.findUnique({ where: { id }, include });
  if (!existing || existing.voidedAt) throw notFound("Jurnal tidak ditemukan.");
  if (existing.kind !== "UMUM") throw badRequest("Jurnal sistem tidak bisa dibatalkan manual.");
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
  const d = e.lines.find((l) => l.debit > 0n)!;
  const c = e.lines.find((l) => l.credit > 0n)!;
  return {
    id: e.id, voucherNo: e.voucherNo, date: toISODate(e.date), month: monthOf(toISODate(e.date)),
    debitAccountId: d.accountId, creditAccountId: c.accountId, amount: toNum0(d.debit),
    description: e.description, receiptNo: e.receiptNo, dueDate: e.dueDate ? toISODate(e.dueDate) : null, eventId: e.eventId, partyId: e.partyId,
  };
}

/**
 * Peringatan sebelum menyimpan (tidak memblokir): tanggal setelah hari ini, kas menjadi minus, dan
 * pelunasan yang melebihi sisa utang/piutang pihak itu. Validasi wajib tetap memakai validate().
 */
export async function precheckJournal(input: JournalInput, editId?: number) {
  const v = await validate(input);
  const date = toISODate(v.date);
  const warnings: string[] = [];
  const rp = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;
  const amount = toNum0(v.amount);
  if (date > todayJakarta()) warnings.push(`Tanggal ${date} belum terjadi (hari ini ${todayJakarta()}).`);
  const [debit, credit] = await Promise.all([
    prisma.account.findUniqueOrThrow({ where: { id: v.debitId } }),
    prisma.account.findUniqueOrThrow({ where: { id: v.creditId } }),
  ]);
  if (credit.cashCategory === "KAS") {
    const s = await getActiveSettings();
    const engineInput = await loadEngineInput(prisma, s);
    if (editId) engineInput.journal = engineInput.journal.filter((j) => j.id !== editId);
    const saldo = cashBalanceAt(engineInput, credit.name, date).balance;
    if (saldo - amount < 0) warnings.push(`Saldo ${credit.name} per ${date} ${rp(saldo)}; setelah transaksi ini menjadi ${rp(saldo - amount)}.`);
  }
  // Pelunasan: Dr akun utang (membayar) atau Cr akun piutang (menerima).
  const settles = partyAccountKind(debit) === "UTANG" ? debit : partyAccountKind(credit) === "PIUTANG" ? credit : null;
  if (settles && v.partyId) {
    const party = await prisma.party.findUniqueOrThrow({ where: { id: v.partyId } });
    const sisa = await partyRemaining(settles.name, party.name, date, editId);
    if (amount > sisa) warnings.push(`Sisa ${settles.name} atas nama ${party.name} per ${date} hanya ${rp(sisa)}; pembayaran ${rp(amount)} membuat lebih bayar ${rp(amount - sisa)}.`);
  }
  return { warnings };
}
