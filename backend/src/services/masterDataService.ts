// Master data: Daftar Akun, Pihak (karyawan & supplier), Event.
import { AccountGroup, CashCategory, NormalSide, PartyType, Prisma } from "@prisma/client";
import prisma from "../prismaClient";
import { SessionUser } from "../middleware/auth";
import { badRequest, locked, notFound } from "../utils/httpError";
import { getActiveSettings, getFirstFiscalYear } from "./settingsService";
import { openingFromPreviousYear } from "./ledgerService";
import { parseAmount, toNum0 } from "../utils/money";
import { fromISODate, toISODate } from "../utils/dates";
import { logAudit } from "./auditService";
import { ACC } from "../engine/engine";

const ACCOUNT_GROUPS = Object.values(AccountGroup) as string[];
const CASH_CATEGORIES = Object.values(CashCategory) as string[];
const CASH_FLOW_LINES = ["OP1", "OP2", "OP3", "OP4", "OP5", "OP6", "OP7", "IN1", "FN1", "FN2", "FN3"];
const PARTY_TYPES = Object.values(PartyType) as string[];

// ---------- akun ----------
/** Saldo awal tahun dilihat. Tahun pertama: diinput (bisa diubah). Tahun berikutnya: saldo akhir tahun sebelumnya. */
export async function listAccounts() {
  const s = await getActiveSettings();
  const firstYear = await getFirstFiscalYear();
  const carried = s.fiscalYear > firstYear ? await openingFromPreviousYear(prisma, s.fiscalYear) : null;
  const rows = await prisma.account.findMany({
    orderBy: { code: "asc" },
    include: { _count: { select: { journalLines: true } } },
  });
  return rows.map((a) => ({
    id: a.id, code: a.code, name: a.name, group: a.group, reportLine: a.reportLine, normalSide: a.normalSide,
    cashCategory: a.cashCategory, cashFlowLine: a.cashFlowLine,
    openingBalance: carried ? carried[a.name] ?? 0 : toNum0(a.openingBalance),
    openingEditable: !carried,
    description: a.description, isActive: a.isActive, isUsed: a._count.journalLines > 0,
    isCustom: isCustomAccount(a),
  }));
}

/**
 * Saldo awal hanya diinput untuk tahun buku pertama. Saldo itu terbawa ke tahun-tahun berikutnya, jadi
 * tidak boleh diubah lagi bila tahun berikutnya sudah punya bulan yang ditutup.
 */
async function assertOpeningEditable() {
  const s = await getActiveSettings();
  const firstYear = await getFirstFiscalYear();
  if (s.fiscalYear !== firstYear) {
    throw badRequest(`Saldo awal ${s.fiscalYear} dihitung otomatis dari saldo akhir ${s.fiscalYear - 1} dan tidak bisa diubah. Perbaiki transaksi tahun ${s.fiscalYear - 1}.`);
  }
  const laterClosed = await prisma.setting.findFirst({ where: { fiscalYear: { gt: firstYear }, closedMonth: { gt: 0 } } });
  if (laterClosed) {
    throw locked(`Saldo awal ${firstYear} terbawa ke tahun buku ${laterClosed.fiscalYear} yang sudah punya bulan ditutup. Buka kembali bulan-bulan itu dulu.`);
  }
}

export interface AccountInput {
  code?: string;
  name?: string;
  group?: string;
  reportLine?: string | null;
  normalSide?: string;
  cashCategory?: string;
  cashFlowLine?: string | null;
  openingBalance?: unknown;
  description?: string | null;
  isActive?: boolean;
}

function validateAccount(i: AccountInput, partial: boolean): Prisma.AccountUpdateInput {
  const data: Prisma.AccountUpdateInput = {};
  if (!partial || i.code !== undefined) {
    if (!i.code?.trim()) throw badRequest("Kode akun wajib diisi.");
    data.code = i.code.trim();
  }
  if (!partial || i.name !== undefined) {
    if (!i.name?.trim()) throw badRequest("Nama akun wajib diisi.");
    data.name = i.name.trim();
  }
  if (!partial || i.group !== undefined) {
    if (!ACCOUNT_GROUPS.includes(i.group ?? "")) throw badRequest("Kelompok akun tidak valid.");
    data.group = i.group as AccountGroup;
  }
  if (!partial || i.normalSide !== undefined) {
    if (i.normalSide !== "D" && i.normalSide !== "K") throw badRequest("Saldo normal harus D atau K.");
    data.normalSide = i.normalSide as NormalSide;
  }
  if (!partial || i.cashCategory !== undefined) {
    if (!CASH_CATEGORIES.includes(i.cashCategory ?? "")) throw badRequest("Kategori arus kas tidak valid.");
    data.cashCategory = i.cashCategory as CashCategory;
  }
  if (i.cashFlowLine !== undefined) {
    if (i.cashFlowLine && !CASH_FLOW_LINES.includes(i.cashFlowLine)) throw badRequest("Baris arus kas tidak valid.");
    data.cashFlowLine = i.cashFlowLine || null;
  }
  if (i.openingBalance !== undefined) {
    data.openingBalance = parseAmount(i.openingBalance, "Saldo awal", { allowNull: true }) ?? 0n;
  }
  if (i.reportLine !== undefined) data.reportLine = i.reportLine || null;
  if (i.description !== undefined) data.description = i.description || null;
  if (i.isActive !== undefined) data.isActive = Boolean(i.isActive);
  return data;
}

/**
 * Jenis akun yang boleh ditambah owner. Laba Rugi & Neraca menyusun pos dari akun tertentu (lihat ACC di engine.ts);
 * hanya beban usaha 61xx dan pendapatan usaha 41xx yang otomatis ikut tampil di Laba Rugi. Akun kelompok lain akan
 * hilang dari laporan dan membuat neraca tidak seimbang.
 */
export type CustomAccountKind = "BEBAN" | "PENDAPATAN";
const CUSTOM_KIND: Record<CustomAccountKind, { prefix: string; first: number; normal: NormalSide; cashFlowLine: string; label: string }> = {
  BEBAN: { prefix: "61", first: 6112, normal: "D", cashFlowLine: "OP6", label: "beban usaha" },
  PENDAPATAN: { prefix: "41", first: 4103, normal: "K", cashFlowLine: "OP1", label: "pendapatan usaha" },
};

function assertSupportedNewAccount(i: AccountInput) {
  const code = i.code?.trim() ?? "";
  const kind = i.group === "BEBAN" || i.group === "PENDAPATAN" ? CUSTOM_KIND[i.group] : null;
  if (!kind || !new RegExp(`^${kind.prefix}\\d{2}$`).test(code)) {
    throw badRequest("Akun baru hanya bisa berupa beban usaha (kode 61xx, mis. 6112) atau pendapatan usaha (kode 41xx, mis. 4103), supaya ikut tampil di Laba Rugi.");
  }
  if (i.normalSide !== kind.normal) throw badRequest(`Akun ${kind.label} bersaldo normal ${kind.normal}.`);
}

/** Kode kosong berikutnya untuk jenis akun tambahan (6112… atau 4103…). */
async function nextCustomCode(kind: CustomAccountKind): Promise<string> {
  const k = CUSTOM_KIND[kind];
  const used = new Set((await prisma.account.findMany({ where: { code: { startsWith: k.prefix } }, select: { code: true } })).map((a) => a.code));
  for (let n = k.first; n <= Number(`${k.prefix}99`); n++) if (!used.has(String(n))) return String(n);
  throw badRequest(`Kode akun ${k.label} ${k.prefix}xx sudah habis.`);
}

export async function createAccount(user: SessionUser, i: AccountInput) {
  assertSupportedNewAccount(i);
  const data = validateAccount(i, false) as Prisma.AccountCreateInput;
  // Arus kas: pendapatan masuk "penerimaan dari pelanggan", beban ke "beban operasional lainnya".
  data.cashCategory = "OPERASI";
  data.cashFlowLine = CUSTOM_KIND[i.group as CustomAccountKind].cashFlowLine;
  const row = await prisma.account.create({ data });
  await logAudit(prisma, { userId: user.id, tableName: "accounts", recordId: row.id, action: "CREATE", after: row });
  return row.id;
}

/** Akun yang sudah dipakai tidak boleh dihapus — hanya dinonaktifkan (isActive=false). */
export async function updateAccount(user: SessionUser, id: number, i: AccountInput) {
  const before = await prisma.account.findUnique({ where: { id } });
  if (!before) throw notFound("Akun tidak ditemukan.");
  const data = validateAccount(i, true);
  if (data.openingBalance !== undefined && data.openingBalance !== before.openingBalance) await assertOpeningEditable();
  const used =(await prisma.journalLine.count({ where: { accountId: id } })) > 0;
  if (used && ((data.normalSide && data.normalSide !== before.normalSide) || (data.group && data.group !== before.group))) {
    throw badRequest("Akun yang sudah dipakai tidak boleh diubah kelompok atau saldo normalnya.");
  }
  if (used && data.name && data.name !== before.name) {
    // Mesin hitung merujuk akun inti berdasarkan nama (lihat ACC di engine.ts).
    throw badRequest("Nama akun yang sudah dipakai tidak boleh diubah.");
  }
  const row = await prisma.account.update({ where: { id }, data });
  await logAudit(prisma, { userId: user.id, tableName: "accounts", recordId: id, action: "UPDATE", before, after: row });
  return id;
}

/**
 * Akun bawaan (35 akun Excel v2) tidak bisa dihapus atau dipindah jenis; hanya akun tambahan:
 * beban 61xx (6112 dst.) dan pendapatan 41xx (4103 dst.).
 */
const isCustomAccount = (a: { code: string; group: string; name: string }) =>
  !(Object.values(ACC) as string[]).includes(a.name) &&
  ((a.group === "BEBAN" && /^61\d{2}$/.test(a.code) && a.code > "6111") ||
    (a.group === "PENDAPATAN" && /^41\d{2}$/.test(a.code) && a.code > "4102"));

/**
 * Pindahkan akun tambahan ke jenis lain (beban ⇄ pendapatan), mis. "Pendapatan Merchandise" yang terlanjur dibuat
 * sebagai beban 6112. Kode diganti ke nomor kosong jenis tujuan; semua jurnal yang memakai akun ini ikut pindah pos
 * di Laba Rugi. Ditolak bila akun dipakai di bulan yang sudah ditutup, supaya laporan yang terkunci tidak berubah.
 */
export async function changeAccountKind(user: SessionUser, id: number, kind: unknown) {
  if (kind !== "BEBAN" && kind !== "PENDAPATAN") throw badRequest("Jenis akun harus BEBAN atau PENDAPATAN.");
  const before = await prisma.account.findUnique({ where: { id } });
  if (!before) throw notFound("Akun tidak ditemukan.");
  if (!isCustomAccount(before)) throw badRequest(`Jenis akun bawaan "${before.name}" tidak bisa diubah.`);
  if (before.group === kind) throw badRequest(`Akun "${before.name}" sudah berjenis ${CUSTOM_KIND[kind].label}.`);
  if (before.openingBalance !== 0n) throw badRequest("Akun yang punya saldo awal tidak bisa dipindah jenis.");

  const settings = await prisma.setting.findMany({ select: { fiscalYear: true, closedMonth: true } });
  const closedUpTo = new Map(settings.map((s) => [s.fiscalYear, s.closedMonth]));
  const lines = await prisma.journalLine.findMany({
    where: { accountId: id, entry: { voidedAt: null } },
    select: { entry: { select: { date: true } } },
  });
  for (const l of lines) {
    const iso = toISODate(l.entry.date);
    const y = Number(iso.slice(0, 4));
    const m = Number(iso.slice(5, 7));
    if (m <= (closedUpTo.get(y) ?? 0)) {
      throw locked(`Akun "${before.name}" sudah dipakai di bulan ${iso.slice(0, 7)} yang sudah ditutup. Buka kembali bulan itu dulu, lalu pindahkan jenisnya.`);
    }
  }

  const k = CUSTOM_KIND[kind];
  const after = await prisma.account.update({
    where: { id },
    data: { group: kind, code: await nextCustomCode(kind), normalSide: k.normal, cashCategory: "OPERASI", cashFlowLine: k.cashFlowLine },
  });
  await logAudit(prisma, { userId: user.id, tableName: "accounts", recordId: id, action: "UPDATE", before, after });
  return { id, code: after.code, message: `Akun "${after.name}" dipindah ke ${k.label} dengan kode ${after.code}.` };
}

/** Hasil hapus opsi dari dropdown: dihapus permanen, atau dinonaktifkan karena sudah dipakai data lain. */
export type RemoveResult = { id: number; removed: "deleted" | "deactivated"; message: string };

/**
 * Hapus akun beban tambahan. Belum dipakai → dihapus permanen. Sudah dipakai (jurnal, saldo awal, aset) →
 * dinonaktifkan saja supaya riwayat & laporan tetap utuh; akun tidak muncul lagi di dropdown.
 */
export async function removeAccount(user: SessionUser, id: number): Promise<RemoveResult> {
  const before = await prisma.account.findUnique({
    where: { id },
    include: { _count: { select: { journalLines: true, openingBalanceDetails: true, fixedAssets: true } } },
  });
  if (!before) throw notFound("Akun tidak ditemukan.");
  if (!isCustomAccount(before)) throw badRequest(`Akun bawaan "${before.name}" tidak bisa dihapus. Nonaktifkan lewat Pengaturan › Daftar akun bila tidak dipakai.`);
  const { _count, ...row } = before;
  const used = _count.journalLines + _count.openingBalanceDetails + _count.fixedAssets > 0 || row.openingBalance !== 0n;
  if (used) {
    const after = await prisma.account.update({ where: { id }, data: { isActive: false } });
    await logAudit(prisma, { userId: user.id, tableName: "accounts", recordId: id, action: "UPDATE", before: row, after });
    return { id, removed: "deactivated", message: `Akun "${row.name}" sudah dipakai, jadi dinonaktifkan (tidak muncul lagi di pilihan). Riwayatnya tetap ada.` };
  }
  await prisma.$transaction(async (tx) => {
    await tx.account.delete({ where: { id } });
    await logAudit(tx, { userId: user.id, tableName: "accounts", recordId: id, action: "VOID", before: row });
  });
  return { id, removed: "deleted", message: `Akun "${row.name}" dihapus.` };
}

// ---------- rincian saldo awal per pihak (sheet AKUN, bawah) ----------
export async function listOpeningDetails() {
  const rows = await prisma.openingBalanceDetail.findMany({
    include: { party: { select: { name: true } } },
    orderBy: [{ accountId: "asc" }, { id: "asc" }],
  });
  return rows.map((r) => ({ id: r.id, accountId: r.accountId, partyId: r.partyId, partyName: r.party.name, amount: toNum0(r.amount) }));
}

/** Ganti seluruh rincian satu akun. Jumlah rincian tidak dipaksa sama dengan saldo awal akun — selisihnya ditampilkan di UI. */
export async function replaceOpeningDetails(user: SessionUser, accountId: number, rows: { partyId?: unknown; amount?: unknown }[]) {
  const account = await prisma.account.findUnique({ where: { id: accountId } });
  if (!account) throw notFound("Akun tidak ditemukan.");
  await assertOpeningEditable();
  if (!Array.isArray(rows)) throw badRequest("Rincian harus berupa daftar.");
  const data = rows.map((r) => {
    const partyId = Number(r.partyId);
    if (!Number.isInteger(partyId) || partyId <= 0) throw badRequest("Pilih pihak untuk setiap baris rincian.");
    return { accountId, partyId, amount: parseAmount(r.amount, "Nominal rincian", { positive: true })! };
  });
  if (new Set(data.map((d) => d.partyId)).size !== data.length) throw badRequest("Satu pihak hanya boleh muncul sekali per akun.");
  const before = await prisma.openingBalanceDetail.findMany({ where: { accountId } });
  await prisma.$transaction(async (tx) => {
    await tx.openingBalanceDetail.deleteMany({ where: { accountId } });
    if (data.length) await tx.openingBalanceDetail.createMany({ data });
    const after = await tx.openingBalanceDetail.findMany({ where: { accountId } });
    await logAudit(tx, { userId: user.id, tableName: "opening_balance_details", recordId: accountId, action: "UPDATE", before, after });
  });
  return accountId;
}

// ---------- pihak ----------
export async function listParties(opts: { type?: string; activeOnly?: boolean } = {}) {
  const rows = await prisma.party.findMany({
    where: {
      ...(opts.type && PARTY_TYPES.includes(opts.type) ? { type: opts.type as PartyType } : {}),
      ...(opts.activeOnly ? { isActive: true } : {}),
    },
    orderBy: { name: "asc" },
  });
  return rows.map((p) => ({ id: p.id, name: p.name, type: p.type, isActive: p.isActive }));
}

export async function upsertParty(
  user: SessionUser,
  id: number | null,
  i: { name?: string; type?: string; isActive?: boolean },
) {
  const data: Prisma.PartyUpdateInput = {};
  if (!id || i.name !== undefined) {
    const name = (i.name ?? "").trim().replace(/\s+/g, " ");
    if (!name) throw badRequest("Nama wajib diisi. Ejaan harus sama dengan master Staff/Suppliers di Parang-ops.");
    data.name = name;
  }
  if (!id || i.type !== undefined) {
    if (!PARTY_TYPES.includes(i.type ?? "")) throw badRequest("Jenis pihak tidak valid.");
    data.type = i.type as PartyType;
  }
  if (i.isActive !== undefined) data.isActive = Boolean(i.isActive);
  if (id) {
    const before = await prisma.party.findUnique({ where: { id } });
    if (!before) throw notFound("Pihak tidak ditemukan.");
    const row = await prisma.party.update({ where: { id }, data });
    await logAudit(prisma, { userId: user.id, tableName: "parties", recordId: id, action: "UPDATE", before, after: row });
    return id;
  }
  const row = await prisma.party.create({ data: data as Prisma.PartyCreateInput });
  await logAudit(prisma, { userId: user.id, tableName: "parties", recordId: row.id, action: "CREATE", after: row });
  return row.id;
}

/**
 * Hapus pihak. Belum dipakai → dihapus permanen. Sudah dipakai (jurnal, bon karyawan, rincian saldo awal) →
 * dinonaktifkan supaya riwayat tetap utuh; pihak tidak muncul lagi di dropdown.
 */
export async function removeParty(user: SessionUser, id: number): Promise<RemoveResult> {
  const before = await prisma.party.findUnique({
    where: { id },
    include: { _count: { select: { journalEntries: true, staffBons: true, openingBalanceDetails: true } } },
  });
  if (!before) throw notFound("Pihak tidak ditemukan.");
  const { _count, ...row } = before;
  if (_count.journalEntries + _count.staffBons + _count.openingBalanceDetails > 0) {
    const after = await prisma.party.update({ where: { id }, data: { isActive: false } });
    await logAudit(prisma, { userId: user.id, tableName: "parties", recordId: id, action: "UPDATE", before: row, after });
    return { id, removed: "deactivated", message: `"${row.name}" sudah dipakai, jadi dinonaktifkan (tidak muncul lagi di pilihan). Riwayatnya tetap ada.` };
  }
  await prisma.$transaction(async (tx) => {
    await tx.party.delete({ where: { id } });
    await logAudit(tx, { userId: user.id, tableName: "parties", recordId: id, action: "VOID", before: row });
  });
  return { id, removed: "deleted", message: `"${row.name}" dihapus.` };
}

// ---------- event ----------
export async function listEvents() {
  const rows = await prisma.event.findMany({ orderBy: [{ startDate: "asc" }, { name: "asc" }] });
  return rows.map((e) => ({
    id: e.id, name: e.name, startDate: e.startDate ? toISODate(e.startDate) : null, notes: e.notes,
  }));
}

/** Keterangan terakhir per event (tabel event_notes menyimpan riwayatnya), dipakai di Analisis Event. */
export async function latestEventNotes(): Promise<Record<string, string>> {
  const rows = await prisma.eventNote.findMany({ orderBy: { id: "asc" }, include: { event: { select: { name: true } } } });
  return Object.fromEntries(rows.map((r) => [r.event.name, r.note]));
}

export async function addEventNote(user: SessionUser, eventId: number, note: unknown) {
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) throw notFound("Event tidak ditemukan.");
  const text = typeof note === "string" ? note.trim() : "";
  const row = await prisma.eventNote.create({ data: { eventId, note: text } });
  await logAudit(prisma, { userId: user.id, tableName: "event_notes", recordId: row.id, action: "CREATE", after: row });
  return row.id;
}

export async function createEvent(user: SessionUser, i: { name?: string; startDate?: string | null; notes?: string | null }) {
  const name = (i.name ?? "").trim();
  if (!name) throw badRequest("Nama event wajib diisi.");
  const row = await prisma.event.create({
    data: { name, startDate: i.startDate ? fromISODate(i.startDate) : null, notes: i.notes || null },
  });
  await logAudit(prisma, { userId: user.id, tableName: "events", recordId: row.id, action: "CREATE", after: row });
  return row.id;
}

/** Hapus event yang belum dipakai di jurnal mana pun (event tidak punya status nonaktif). Catatannya ikut terhapus. */
export async function removeEvent(user: SessionUser, id: number): Promise<RemoveResult> {
  const before = await prisma.event.findUnique({ where: { id }, include: { eventNotes: true, _count: { select: { journalEntries: true } } } });
  if (!before) throw notFound("Event tidak ditemukan.");
  const { _count, ...row } = before;
  if (_count.journalEntries > 0) {
    throw badRequest(`Event "${row.name}" sudah dipakai di ${_count.journalEntries} transaksi jurnal, jadi tidak bisa dihapus. Lepaskan tag event dari transaksi itu dulu.`);
  }
  await prisma.$transaction(async (tx) => {
    await tx.eventNote.deleteMany({ where: { eventId: id } });
    await tx.event.delete({ where: { id } });
    await logAudit(tx, { userId: user.id, tableName: "events", recordId: id, action: "VOID", before: row });
  });
  return { id, removed: "deleted", message: `Event "${row.name}" dihapus.` };
}
