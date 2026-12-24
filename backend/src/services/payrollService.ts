// Gaji karyawan (spesifikasi Logika 20), khusus owner. Absensi diisi per periode, hitungannya di engine/payroll.ts.
// Menyetujui gaji mengunci periode itu dan membuat jurnalnya: satu jurnal kas untuk total gaji (jadi gaji per orang
// tidak terlihat di menu Jurnal), dan satu jurnal per orang hanya untuk potongan bon.
import { Payroll, Prisma } from "@prisma/client";
import prisma from "../prismaClient";
import { ACC, BULAN } from "../engine/engine";
import { Attendance, computePay, LateMode, PayAmounts, payrollPeriod, PayrollRules, PayRates, periodDays } from "../engine/payroll";
import { SessionUser } from "../middleware/auth";
import { badRequest, notFound } from "../utils/httpError";
import { fromISODate, monthOf, todayJakarta, toISODate, yearOf } from "../utils/dates";
import { decToNum, parseAmount, parseCount, toNum0 } from "../utils/money";
import { logAudit } from "./auditService";
import { insertJournal, PAYROLL_SOURCE, validate as validateJournal, ValidJournal } from "./journalService";
import { bonBalances } from "./partyBalanceService";
import { assertDateOpen, getActiveSettings } from "./settingsService";

const LATE_MODES: LateMode[] = ["NONE", "PER_EVENT", "PER_MINUTE"];
const rp = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;
const tgl = (d: Date | string) => {
  const [y, m, day] = (typeof d === "string" ? d : toISODate(d)).split("-").map(Number);
  return `${day} ${BULAN[m - 1]} ${y}`;
};
const label = (p: { year: number; month: number }) => `${BULAN[p.month - 1]} ${p.year}`;

interface Row {
  partyId: number;
  name: string;
  position: string;
  hasRate: boolean;
  rates: PayRates;
  attendance: Attendance;
  note: string;
  amounts: PayAmounts;
  /** sisa bon per tanggal bayar */
  bonBalance: number;
}
interface Snapshot { rules: PayrollRules; rows: Row[] }

// ---------- tarif & aturan ----------
async function loadRules(): Promise<PayrollRules> {
  const r = await prisma.payrollRule.findUnique({ where: { id: 1 } });
  return {
    lateMode: (r?.lateMode as LateMode) ?? "NONE", lateAmount: toNum0(r?.lateAmount),
    sickPaid: r?.sickPaid ?? false, halfDayMeal: r?.halfDayMeal ?? true,
  };
}

export async function payrollSetup() {
  const staff = await prisma.party.findMany({ where: { type: "KARYAWAN", isActive: true }, include: { payrollRate: true }, orderBy: { name: "asc" } });
  return {
    rules: await loadRules(),
    staff: staff.map((p) => ({
      partyId: p.id, name: p.name, position: p.payrollRate?.position ?? "",
      dailyRate: p.payrollRate ? toNum0(p.payrollRate.dailyRate) : null,
      mealPerDay: toNum0(p.payrollRate?.mealPerDay), overtimePerHour: toNum0(p.payrollRate?.overtimePerHour),
    })),
  };
}

export async function savePayrollSetup(user: SessionUser, body: { rules?: Record<string, unknown>; staff?: Record<string, unknown>[] }) {
  const r = body.rules ?? {};
  const lateMode = r.lateMode as LateMode;
  if (!LATE_MODES.includes(lateMode)) throw badRequest("Pilih cara potong telat.");
  const lateAmount = lateMode === "NONE" ? 0n : parseAmount(r.lateAmount, "Potongan telat", { positive: true })!;
  const rules = { lateMode, lateAmount, sickPaid: r.sickPaid === true, halfDayMeal: r.halfDayMeal === true, updatedById: user.id };
  if (!Array.isArray(body.staff)) throw badRequest("Daftar tarif tidak terkirim. Muat ulang halaman.");
  const known = await prisma.party.findMany({ where: { type: "KARYAWAN" }, include: { payrollRate: true } });
  const rates = body.staff.flatMap((x) => {
    const party = known.find((p) => p.id === Number(x.partyId));
    if (!party) throw badRequest("Karyawan tidak ditemukan. Muat ulang halaman.");
    const dailyRate = parseAmount(x.dailyRate, `Tarif harian ${party.name}`, { allowNull: true });
    // Kosong = belum diisi, boleh dilengkapi nanti. Yang sudah punya tarif tidak dikosongkan diam-diam.
    if (dailyRate === null && !party.payrollRate) return [];
    if (!dailyRate) throw badRequest(`Tarif harian ${party.name} harus lebih dari 0.`);
    return [{
      before: party.payrollRate,
      data: {
        partyId: party.id, position: String(x.position ?? "").trim().slice(0, 60), dailyRate,
        mealPerDay: parseAmount(x.mealPerDay, `Uang makan ${party.name}`, { allowNull: true }) ?? 0n,
        overtimePerHour: parseAmount(x.overtimePerHour, `Lembur ${party.name}`, { allowNull: true }) ?? 0n,
      },
    }];
  });
  await prisma.$transaction(async (tx) => {
    const before = await tx.payrollRule.findUnique({ where: { id: 1 } });
    const same = before && before.lateMode === rules.lateMode && before.lateAmount === rules.lateAmount
      && before.sickPaid === rules.sickPaid && before.halfDayMeal === rules.halfDayMeal;
    if (!same) {
      const after = await tx.payrollRule.upsert({ where: { id: 1 }, create: { id: 1, ...rules }, update: rules });
      await logAudit(tx, { userId: user.id, tableName: "payroll_rules", recordId: 1, action: before ? "UPDATE" : "CREATE", before: before ?? undefined, after });
    }
    for (const { before: b, data } of rates) {
      if (b && b.position === data.position && b.dailyRate === data.dailyRate && b.mealPerDay === data.mealPerDay && b.overtimePerHour === data.overtimePerHour) continue;
      const after = await tx.payrollRate.upsert({
        where: { partyId: data.partyId }, create: { ...data, updatedById: user.id }, update: { ...data, updatedById: user.id },
      });
      await logAudit(tx, { userId: user.id, tableName: "payroll_rates", recordId: data.partyId, action: b ? "UPDATE" : "CREATE", before: b ?? undefined, after });
    }
  }, { timeout: 30_000 });
  return payrollSetup();
}

// ---------- periode gaji ----------
const EMPTY: Attendance = { fullDays: 0, halfDays: 0, sickDays: 0, leaveDays: 0, lateCount: 0, lateMinutes: 0, overtimeHours: 0, bonus: 0, bonCut: 0 };

/** Baris gaji: dari snapshot bila sudah disetujui, dihitung dari tarif sekarang bila masih draf. */
async function rowsOf(p: Payroll): Promise<Snapshot> {
  if (p.status === "APPROVED") return p.snapshot as unknown as Snapshot;
  const rules = await loadRules();
  const lines = await prisma.payrollLine.findMany({ where: { payrollId: p.id } });
  // Karyawan aktif, ditambah yang sudah nonaktif tetapi absensinya sudah diisi di periode ini.
  const staff = await prisma.party.findMany({
    where: { OR: [{ type: "KARYAWAN", isActive: true }, { id: { in: lines.map((l) => l.partyId) } }] },
    include: { payrollRate: true }, orderBy: { name: "asc" },
  });
  const bon = await bonBalances(toISODate(p.payDate));
  return {
    rules,
    rows: staff.map((s) => {
      const l = lines.find((x) => x.partyId === s.id);
      const attendance: Attendance = l
        ? {
          fullDays: l.fullDays, halfDays: l.halfDays, sickDays: l.sickDays, leaveDays: l.leaveDays, lateCount: l.lateCount, lateMinutes: l.lateMinutes,
          overtimeHours: decToNum(l.overtimeHours), bonus: toNum0(l.bonus), bonCut: toNum0(l.bonCut),
        }
        : EMPTY;
      const rates = {
        dailyRate: toNum0(s.payrollRate?.dailyRate), mealPerDay: toNum0(s.payrollRate?.mealPerDay), overtimePerHour: toNum0(s.payrollRate?.overtimePerHour),
      };
      return {
        partyId: s.id, name: s.name, position: s.payrollRate?.position ?? "", hasRate: !!s.payrollRate, rates, attendance,
        note: l?.note ?? "", amounts: computePay(rules, rates, attendance), bonBalance: bon.get(s.name) ?? 0,
      };
    }),
  };
}

const worked = (a: Attendance) => a.fullDays + a.halfDays + a.sickDays + a.leaveDays + a.overtimeHours + a.bonus > 0;

/** Yang harus dibetulkan sebelum disetujui. */
function problemsOf(rows: Row[]) {
  const out: string[] = [];
  for (const r of rows) {
    if (worked(r.attendance) && !r.hasRate) out.push(`${r.name}: tarif harian belum diisi.`);
    if (r.amounts.bonCut > Math.max(0, r.bonBalance)) out.push(`${r.name}: potongan bon ${rp(r.amounts.bonCut)} melebihi sisa bon ${rp(Math.max(0, r.bonBalance))}.`);
    if (r.amounts.net < 0) out.push(`${r.name}: potongan bon melebihi gajinya.`);
  }
  if (!rows.some((r) => r.amounts.gross > 0)) out.push("Belum ada absensi yang menghasilkan gaji.");
  return out;
}

function warningsOf(p: Payroll, { rules, rows }: Snapshot) {
  const out: string[] = [];
  const [from, to, pay] = [p.startDate, p.endDate, p.payDate].map(toISODate);
  if (todayJakarta() < to) out.push(`Periode baru selesai ${tgl(to)}; absensi mungkin belum lengkap.`);
  if (monthOf(pay) !== p.month) out.push(`Tanggal bayar di luar bulan ${label(p)}, jadi beban gajinya masuk ke bulan ${BULAN[monthOf(pay) - 1]}.`);
  const empty = rows.filter((r) => !worked(r.attendance)).map((r) => r.name);
  if (empty.length) out.push(`Belum ada absensi: ${empty.join(", ")}.`);
  if (rules.lateMode === "NONE" && rows.some((r) => r.attendance.lateCount > 0)) out.push("Ada yang telat, tetapi potongan telat belum diatur di Tarif & aturan.");
  const days = periodDays(from, to);
  const full = rows.filter((r) => r.attendance.fullDays + r.attendance.halfDays >= days).map((r) => r.name);
  if (full.length) out.push(`Masuk setiap hari tanpa libur: ${full.join(", ")}. Pastikan jumlah harinya benar.`);
  return out;
}

async function view(p: Payroll) {
  const snap = await rowsOf(p);
  const journals = await prisma.journalEntry.findMany({
    where: { sourceType: PAYROLL_SOURCE, sourceRef: String(p.id), voidedAt: null }, select: { voucherNo: true }, orderBy: { id: "asc" },
  });
  const sum = (k: keyof PayAmounts) => snap.rows.reduce((n, r) => n + r.amounts[k], 0);
  const approved = p.status === "APPROVED";
  return {
    id: p.id, year: p.year, month: p.month, status: p.status, startDate: toISODate(p.startDate), endDate: toISODate(p.endDate),
    payDate: toISODate(p.payDate), cashAccountId: p.cashAccountId, days: periodDays(toISODate(p.startDate), toISODate(p.endDate)),
    ...snap,
    totals: { base: sum("base"), meal: sum("meal"), overtime: sum("overtime"), bonus: sum("bonus"), lateCut: sum("lateCut"), gross: sum("gross"), bonCut: sum("bonCut"), net: sum("net") },
    problems: approved ? [] : problemsOf(snap.rows),
    warnings: approved ? [] : warningsOf(p, snap),
    vouchers: journals.map((j) => j.voucherNo),
  };
}

async function find(id: number) {
  const s = await getActiveSettings();
  const p = await prisma.payroll.findUnique({ where: { id } });
  if (!p || p.year !== s.fiscalYear) throw notFound("Data gaji tidak ditemukan di tahun buku ini.");
  return p;
}
const assertDraft = (p: Payroll) => {
  if (p.status !== "DRAFT") throw badRequest("Gaji ini sudah disetujui. Batalkan persetujuannya dulu kalau ada yang harus diperbaiki.");
};

export async function listPayrolls() {
  const s = await getActiveSettings();
  const rows = await prisma.payroll.findMany({ where: { year: s.fiscalYear }, orderBy: { month: "asc" }, select: { id: true, month: true, status: true } });
  return { year: s.fiscalYear, closedMonth: s.closedMonth, rows };
}

export const getPayroll = async (id: number) => view(await find(id));

export async function createPayroll(user: SessionUser, monthInput: unknown) {
  const s = await getActiveSettings();
  const month = Number(monthInput);
  if (!Number.isInteger(month) || month < 1 || month > 12) throw badRequest("Pilih bulan gajian.");
  const year = s.fiscalYear;
  if (await prisma.payroll.findUnique({ where: { year_month: { year, month } } })) throw badRequest(`Gaji ${label({ year, month })} sudah dibuat.`);
  const before = await prisma.payroll.findFirst({
    where: { OR: [{ year: { lt: year } }, { year, month: { lt: month } }] }, orderBy: [{ year: "desc" }, { month: "desc" }],
  });
  const [py, pm] = month === 1 ? [year - 1, 12] : [year, month - 1];
  // Bulan sebelumnya terlewat di aplikasi: tetap dianggap berakhir tanggal 28.
  const previousEnd = !before ? null : before.year === py && before.month === pm ? toISODate(before.endDate) : `${py}-${String(pm).padStart(2, "0")}-28`;
  const d = payrollPeriod(year, month, previousEnd);
  assertDateOpen(s, d.payDate);
  const p = await prisma.$transaction(async (tx) => {
    const row = await tx.payroll.create({
      data: { year, month, startDate: fromISODate(d.from), endDate: fromISODate(d.to), payDate: fromISODate(d.payDate), createdById: user.id },
    });
    await logAudit(tx, { userId: user.id, tableName: "payrolls", recordId: row.id, action: "CREATE", after: row });
    return row;
  });
  return view(p);
}

type LineInput = Partial<Record<keyof Attendance | "partyId" | "note", unknown>>;
export interface PayrollInput { startDate?: string; endDate?: string; payDate?: string; cashAccountId?: number | null; lines?: LineInput[] }

export async function savePayroll(user: SessionUser, id: number, body: PayrollInput) {
  const s = await getActiveSettings();
  const p = await find(id);
  assertDraft(p);
  const from = String(body.startDate ?? ""), to = String(body.endDate ?? ""), pay = String(body.payDate ?? "");
  const [startDate, endDate, payDate] = [from, to, pay].map(fromISODate);
  if (to < from) throw badRequest("Akhir periode harus setelah awal periode.");
  if (yearOf(to) !== p.year || monthOf(to) !== p.month) throw badRequest(`Akhir periode harus di bulan ${label(p)}.`);
  const days = periodDays(from, to);
  if (days > 35) throw badRequest("Periode gaji paling panjang 35 hari.");
  if (pay < to) throw badRequest("Tanggal bayar tidak boleh sebelum periode selesai.");
  assertDateOpen(s, pay);
  // Hari yang sama tidak boleh dibayar dua kali.
  const clash = await prisma.payroll.findFirst({ where: { id: { not: id }, startDate: { lte: endDate }, endDate: { gte: startDate } } });
  if (clash) throw badRequest(`Periode ini tumpang tindih dengan gaji ${label(clash)} (${tgl(clash.startDate)} sampai ${tgl(clash.endDate)}).`);
  const cashAccountId = body.cashAccountId ? Number(body.cashAccountId) : null;
  if (cashAccountId && !(await prisma.account.findFirst({ where: { id: cashAccountId, cashCategory: "KAS", isActive: true } }))) throw badRequest("Pilih akun kas atau bank untuk membayar gaji.");
  if (!Array.isArray(body.lines)) throw badRequest("Absensi tidak terkirim. Muat ulang halaman.");
  const parties = new Map((await prisma.party.findMany({ where: { type: "KARYAWAN" } })).map((x) => [x.id, x.name]));
  const seen = new Set<number>();
  const lines = body.lines.map((l) => {
    const partyId = Number(l.partyId);
    const name = parties.get(partyId);
    if (!name || seen.has(partyId)) throw badRequest("Daftar karyawan berubah. Muat ulang halaman.");
    seen.add(partyId);
    const count = (k: keyof Attendance, text: string) => parseCount(l[k], `${text} ${name}`) ?? 0;
    const money = (k: keyof Attendance, text: string) => parseAmount(l[k], `${text} ${name}`, { allowNull: true }) ?? 0n;
    const overtimeHours = Number(l.overtimeHours || 0);
    if (!(overtimeHours >= 0 && overtimeHours <= 24 * days) || Math.abs(overtimeHours * 100 - Math.round(overtimeHours * 100)) > 1e-6) {
      throw badRequest(`Jam lembur ${name} tidak wajar. Contoh yang benar: 1,5.`);
    }
    const row = {
      partyId, fullDays: count("fullDays", "Hari masuk"), halfDays: count("halfDays", "Setengah hari"), sickDays: count("sickDays", "Hari sakit"),
      leaveDays: count("leaveDays", "Hari izin"), lateCount: count("lateCount", "Telat"), lateMinutes: count("lateMinutes", "Menit telat"),
      overtimeHours, bonus: money("bonus", "Bonus"), bonCut: money("bonCut", "Potongan bon"), note: String(l.note ?? "").trim().slice(0, 200),
    };
    const total = row.fullDays + row.halfDays + row.sickDays + row.leaveDays;
    if (total > days) throw badRequest(`Jumlah hari ${name} (${total}) melebihi panjang periode (${days} hari).`);
    if (row.lateMinutes > 100_000) throw badRequest(`Menit telat ${name} tidak wajar.`);
    return row;
  });
  const saved = await prisma.$transaction(async (tx) => {
    // Kunci baris: persetujuan yang berjalan bersamaan membuat simpan ini ditolak.
    const { count } = await tx.payroll.updateMany({ where: { id, status: "DRAFT" }, data: { startDate, endDate, payDate, cashAccountId } });
    if (!count) throw badRequest("Gaji ini baru saja disetujui. Muat ulang halaman.");
    const before = await tx.payrollLine.findMany({ where: { payrollId: id } });
    await tx.payrollLine.deleteMany({ where: { payrollId: id } });
    await tx.payrollLine.createMany({ data: lines.map((l) => ({ ...l, payrollId: id })) });
    const row = await tx.payroll.findUniqueOrThrow({ where: { id } });
    await logAudit(tx, { userId: user.id, tableName: "payrolls", recordId: id, action: "UPDATE", before: { ...p, lines: before }, after: { ...row, lines } });
    return row;
  }, { timeout: 30_000 });
  return view(saved);
}

export async function deletePayroll(user: SessionUser, id: number) {
  const p = await find(id);
  assertDraft(p);
  await prisma.$transaction(async (tx) => {
    const lines = await tx.payrollLine.findMany({ where: { payrollId: id } });
    const { count } = await tx.payroll.deleteMany({ where: { id, status: "DRAFT" } });
    if (!count) throw badRequest("Gaji ini baru saja disetujui. Muat ulang halaman.");
    await logAudit(tx, { userId: user.id, tableName: "payrolls", recordId: id, action: "VOID", before: { ...p, lines } });
  });
  return { id };
}

/** `expectedNet` = total yang dilihat owner di layar; bila tarif atau bon sudah berubah, minta diperiksa lagi. */
export async function approvePayroll(user: SessionUser, id: number, expectedNet: unknown) {
  const p = await find(id);
  assertDraft(p);
  if (!p.cashAccountId) throw badRequest("Pilih gaji dibayar dari kas mana.");
  const snap = await rowsOf(p);
  const problems = problemsOf(snap.rows);
  if (problems.length) throw badRequest(problems.join(" "));
  const rows = snap.rows.filter((r) => worked(r.attendance));
  const net = rows.reduce((n, r) => n + r.amounts.net, 0);
  if (Number(expectedNet) !== net) throw badRequest(`Total gaji sekarang ${rp(net)}, berbeda dari yang tampil di layar. Muat ulang dan periksa lagi.`);

  const accounts = await prisma.account.findMany({ where: { name: { in: [ACC.GAJI, ACC.PIUTANG_LAIN] } } });
  const idOf = (name: string) => {
    const a = accounts.find((x) => x.name === name);
    if (!a) throw badRequest(`Akun ${name} tidak ditemukan.`);
    return a.id;
  };
  const period = `${label(p)}, periode ${tgl(p.startDate)} s.d. ${tgl(p.endDate)}`;
  const base = { date: toISODate(p.payDate), debitAccountId: idOf(ACC.GAJI), receiptNo: `GAJI-${p.year}-${String(p.month).padStart(2, "0")}` };
  const entries: ValidJournal[] = [];
  if (net > 0) entries.push(await validateJournal({ ...base, creditAccountId: p.cashAccountId, amount: net, description: `Gaji karyawan ${period} (${rows.length} orang)` }));
  for (const r of rows.filter((x) => x.amounts.bonCut > 0)) {
    entries.push(await validateJournal({
      ...base, creditAccountId: idOf(ACC.PIUTANG_LAIN), amount: r.amounts.bonCut, partyId: r.partyId, description: `Potongan bon ${r.name} dari gaji ${label(p)}`,
    }));
  }
  const saved = await prisma.$transaction(async (tx) => {
    const snapshot = { rules: snap.rules, rows } as unknown as Prisma.InputJsonValue;
    // updatedAt ikut dicek: draf yang disimpan ulang setelah dihitung di atas tidak ikut disetujui.
    const { count } = await tx.payroll.updateMany({
      where: { id, status: "DRAFT", updatedAt: p.updatedAt }, data: { status: "APPROVED", snapshot, approvedById: user.id, approvedAt: new Date() },
    });
    if (!count) throw badRequest("Data gaji baru saja berubah. Muat ulang halaman.");
    for (const v of entries) await insertJournal(tx, user, v, { type: PAYROLL_SOURCE, ref: String(id) });
    const row = await tx.payroll.findUniqueOrThrow({ where: { id } });
    await logAudit(tx, { userId: user.id, tableName: "payrolls", recordId: id, action: "UPDATE", before: p, after: row });
    return row;
  }, { timeout: 60_000 });
  return view(saved);
}

/** Batalkan persetujuan: jurnalnya dibatalkan dan absensinya bisa diperbaiki lagi. Hanya bila bulannya belum ditutup. */
export async function reopenPayroll(user: SessionUser, id: number) {
  const s = await getActiveSettings();
  const p = await find(id);
  if (p.status !== "APPROVED") throw badRequest("Gaji ini belum disetujui.");
  assertDateOpen(s, toISODate(p.payDate));
  const saved = await prisma.$transaction(async (tx) => {
    const { count } = await tx.payroll.updateMany({
      where: { id, status: "APPROVED" }, data: { status: "DRAFT", snapshot: Prisma.DbNull, approvedById: null, approvedAt: null },
    });
    if (!count) throw badRequest("Data gaji baru saja berubah. Muat ulang halaman.");
    const journals = await tx.journalEntry.findMany({ where: { sourceType: PAYROLL_SOURCE, sourceRef: String(id), voidedAt: null }, include: { lines: true } });
    for (const j of journals) {
      const after = await tx.journalEntry.update({ where: { id: j.id }, data: { voidedAt: new Date(), voidedById: user.id } });
      await logAudit(tx, { userId: user.id, tableName: "journal_entries", recordId: j.id, action: "VOID", before: j, after });
    }
    const row = await tx.payroll.findUniqueOrThrow({ where: { id } });
    await logAudit(tx, { userId: user.id, tableName: "payrolls", recordId: id, action: "UPDATE", before: p, after: row });
    return row;
  }, { timeout: 60_000 });
  return view(saved);
}
