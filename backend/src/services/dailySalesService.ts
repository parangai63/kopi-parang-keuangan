import { Prisma } from "@prisma/client";
import prisma from "../prismaClient";
import { calcDay } from "../engine/engine";
import { SessionUser } from "../middleware/auth";
import { badRequest, forbidden, notFound } from "../utils/httpError";
import { daysInMonth, fromISODate, toISODate, todayJakarta } from "../utils/dates";
import { parseAmount, parseCount, toNum, toNum0 } from "../utils/money";
import { assertDateOpen, getActiveSettings } from "./settingsService";
import { logAudit } from "./auditService";
import { DailyFull, dailyInclude as include, toEngineDay } from "./dailyMapping";

// ---------- tanggal gabungan (data lama, satu angka per hari) ----------
const MONEY_FIELDS = ["cashPos", "edcPos", "cashShift1", "cashShift2", "edcSettled", "compliment", "ownerBill"] as const;
const COUNT_FIELDS = ["itemsSold", "transactions"] as const;
type MoneyField = (typeof MONEY_FIELDS)[number];
type CountField = (typeof COUNT_FIELDS)[number];
type Field = MoneyField | CountField | "bons";

const FIELD_LABEL: Record<Field, string> = {
  cashPos: "Tunai (POS)", edcPos: "EDC / QRIS (POS)", cashShift1: "Setoran shift 1", cashShift2: "Setoran shift 2",
  edcSettled: "Settlement EDC", compliment: "Compliment", ownerBill: "Bill owner",
  itemsSold: "Produk terjual", transactions: "Jumlah transaksi", bons: "Bon karyawan",
};

/** Kasir: angka tutup kasir hanya untuk HARI INI; setoran shift untuk hari sebelumnya
 * yang belum diverifikasi admin. Settlement EDC hanya admin/owner. */
const KASIR_TODAY_FIELDS: Field[] = ["cashPos", "edcPos", "compliment", "ownerBill", "itemsSold", "transactions", "bons", "cashShift1", "cashShift2"];
const KASIR_PAST_FIELDS: Field[] = ["cashShift1", "cashShift2"];

// ---------- tanggal per shift ----------
const SHIFT_MONEY = ["cashPos", "edcPos", "cashDeposit", "edcSettled", "compliment", "ownerBill"] as const;
type ShiftField = (typeof SHIFT_MONEY)[number] | CountField | "bons";
const SHIFT_LABEL: Record<ShiftField, string> = {
  cashPos: "Tunai (POS)", edcPos: "EDC / QRIS (POS)", cashDeposit: "Setoran tunai", edcSettled: "Settlement EDC",
  compliment: "Compliment", ownerBill: "Bill owner", itemsSold: "Produk terjual", transactions: "Jumlah transaksi",
  bons: "Bon karyawan",
};
const KASIR_TODAY_SHIFT: ShiftField[] = ["cashPos", "edcPos", "cashDeposit", "compliment", "ownerBill", "itemsSold", "transactions", "bons"];
const KASIR_PAST_SHIFT: ShiftField[] = ["cashDeposit"];

type DayMode = "kosong" | "gabungan" | "shift";

function modeOf(d?: DailyFull | null): DayMode {
  if (!d) return "kosong";
  if (d.shifts.length) return "shift";
  const any = [...MONEY_FIELDS, ...COUNT_FIELDS].some((f) => d[f] != null) || d.staffBons.length > 0;
  return any ? "gabungan" : "kosong";
}

function serializeDay(iso: string, d: DailyFull | null | undefined, threshold: number) {
  const day = toEngineDay(iso, d);
  const calc = calcDay(day, threshold);
  const bonsOf = (shift: number) =>
    (d?.staffBons ?? []).filter((b) => b.shift === shift).map((b) => ({ partyId: b.partyId, party: b.party.name, amount: toNum0(b.amount) }));
  const shifts = ([1, 2] as const).map((no) => {
    const s = d?.shifts.find((x) => x.shift === no);
    return {
      shift: no,
      cashPos: toNum(s?.cashPos), edcPos: toNum(s?.edcPos), cashDeposit: toNum(s?.cashDeposit), edcSettled: toNum(s?.edcSettled),
      compliment: toNum(s?.compliment), ownerBill: toNum(s?.ownerBill), itemsSold: s?.itemsSold ?? null, transactions: s?.transactions ?? null,
      bons: bonsOf(no),
      calc: calc.shifts?.[no - 1] ?? null,
    };
  });
  const { shifts: _engineShifts, ...dayFields } = day;
  return {
    ...dayFields,
    mode: modeOf(d),
    bons: bonsOf(0),
    shifts,
    verifiedAt: d?.verifiedAt ?? null,
    calc,
  };
}

/** Semua tanggal dalam satu bulan (yang belum diisi tampil kosong) + ringkasan bulan. */
export async function listMonth(month: number) {
  const s = await getActiveSettings();
  if (!Number.isInteger(month) || month < 1 || month > 12) throw badRequest("Bulan harus 1–12.");
  const threshold = toNum0(s.cashDiffThreshold);
  const dates = daysInMonth(s.fiscalYear, month);
  const rows = await prisma.dailySale.findMany({
    where: { date: { gte: fromISODate(dates[0]), lte: fromISODate(dates[dates.length - 1]) } },
    include,
  });
  const byDate = new Map(rows.map((r) => [toISODate(r.date), r]));
  const days = dates.map((iso) => serializeDay(iso, byDate.get(iso), threshold));

  const sum = { totalPos: 0, netRevenue: 0, openDays: 0, notOkDays: 0, transactions: 0 };
  for (const d of days) {
    sum.totalPos += d.calc.totalPos;
    sum.netRevenue += d.calc.netRevenue;
    sum.transactions += d.transactions ?? 0;
    if (d.calc.totalPos > 0) {
      sum.openDays++;
      if (d.calc.status !== "OK") sum.notOkDays++;
    }
  }
  const target = toNum0(s.revenueTarget);
  return {
    year: s.fiscalYear,
    month,
    locked: month <= s.closedMonth,
    cashDiffThreshold: threshold,
    days,
    summary: {
      ...sum,
      avgPerDay: sum.openDays ? sum.netRevenue / sum.openDays : null,
      targetAchievement: target && sum.netRevenue ? sum.netRevenue / target : null,
    },
  };
}

/** Tampilan kasir di HP: omzet hari ini + daftar setoran yang belum diisi. */
export async function kasirOverview() {
  const s = await getActiveSettings();
  const today = todayJakarta();
  const threshold = toNum0(s.cashDiffThreshold);
  const firstOpen = `${s.fiscalYear}-${String(s.closedMonth + 1).padStart(2, "0")}-01`;
  const [todayRow, pending] = await Promise.all([
    prisma.dailySale.findUnique({ where: { date: fromISODate(today) }, include }),
    s.closedMonth >= 12
      ? Promise.resolve([] as DailyFull[])
      : prisma.dailySale.findMany({
          where: {
            date: { gte: fromISODate(firstOpen), lt: fromISODate(today) },
            verifiedAt: null,
            OR: [
              // gabungan: tunai POS ada, kedua setoran kosong
              { shifts: { none: {} }, cashPos: { gt: 0 }, cashShift1: null, cashShift2: null },
              // per shift: ada shift dengan tunai POS tetapi setorannya kosong
              { shifts: { some: { cashPos: { gt: 0 }, cashDeposit: null } } },
            ],
          },
          include,
          orderBy: { date: "asc" },
        }),
  ]);
  return {
    today: serializeDay(today, todayRow, threshold),
    pendingDeposits: pending.map((r) => serializeDay(toISODate(r.date), r, threshold)),
  };
}

interface BonInput {
  partyId: number;
  amount: unknown;
}

/** Validasi daftar bon; null jika tidak dikirim. */
async function parseBons(raw: unknown): Promise<{ partyId: number; amount: bigint }[]> {
  if (!Array.isArray(raw)) throw badRequest("Bon karyawan harus berupa daftar.");
  const seen = new Set<number>();
  const bons: { partyId: number; amount: bigint }[] = [];
  for (const b of raw as BonInput[]) {
    const partyId = Number(b?.partyId);
    if (!Number.isInteger(partyId)) throw badRequest("Pilih nama karyawan untuk setiap bon.");
    if (seen.has(partyId)) throw badRequest("Satu karyawan hanya boleh satu baris bon per shift.");
    seen.add(partyId);
    const amount = parseAmount(b.amount, "Nominal bon", { positive: true })!;
    bons.push({ partyId, amount });
  }
  if (bons.length) {
    const found = await prisma.party.count({ where: { id: { in: [...seen] }, isActive: true } });
    if (found !== seen.size) throw badRequest("Ada nama karyawan yang tidak ditemukan atau tidak aktif.");
  }
  return bons;
}

interface ShiftUpdate {
  shift: 1 | 2;
  data: Prisma.DailySaleShiftUncheckedUpdateInput;
  bons?: { partyId: number; amount: bigint }[];
}

/**
 * Simpan (upsert) satu tanggal. Hanya field yang dikirim yang diubah.
 *
 * Dua bentuk body:
 * - per shift (tanggal baru): `{ shifts: [{ shift: 1|2, cashPos, edcPos, cashDeposit, edcSettled, compliment,
 *   ownerBill, itemsSold, transactions, bons }], convert?: true }`. Tanggal gabungan yang sudah berisi angka hanya
 *   bisa diubah ke per shift oleh admin/owner dengan `convert: true` (angka gabungannya dikosongkan).
 * - gabungan (data lama): field tingkat hari seperti sebelumnya; ditolak jika tanggal sudah per shift.
 */
export async function upsertDay(user: SessionUser, iso: string, body: Record<string, unknown>) {
  const s = await getActiveSettings();
  const date = fromISODate(iso);
  assertDateOpen(s, iso);
  const today = todayJakarta();
  if (iso > today) throw badRequest("Tidak bisa mengisi omzet untuk tanggal yang belum terjadi.");

  const existing = await prisma.dailySale.findUnique({ where: { date }, include });
  if (user.role === "KASIR" && existing?.verifiedAt) {
    throw forbidden("Omzet tanggal ini sudah diverifikasi admin dan tidak bisa diubah kasir.");
  }
  const mode = modeOf(existing);
  const sent = (Object.keys(FIELD_LABEL) as Field[]).filter((f) => f in body);

  // ---------- per shift ----------
  if ("shifts" in body) {
    if (sent.length) throw badRequest("Kirim angka per shift saja, jangan dicampur dengan angka gabungan.");
    if (!Array.isArray(body.shifts) || !body.shifts.length) throw badRequest("Data shift harus berupa daftar.");
    const convert = body.convert === true;
    if (mode === "gabungan") {
      if (user.role === "KASIR") throw forbidden("Tanggal ini sudah diisi sebagai gabungan. Minta admin memisahkannya per shift.");
      if (!convert) throw badRequest("Tanggal ini sudah diisi sebagai gabungan. Pilih \"Pisah per shift\" untuk mengubahnya.");
    }
    const updates: ShiftUpdate[] = [];
    const seenShift = new Set<number>();
    for (const raw of body.shifts as Record<string, unknown>[]) {
      const no = Number(raw?.shift);
      if (no !== 1 && no !== 2) throw badRequest("Shift harus 1 atau 2.");
      if (seenShift.has(no)) throw badRequest(`Shift ${no} dikirim dua kali.`);
      seenShift.add(no);
      const fields = (Object.keys(SHIFT_LABEL) as ShiftField[]).filter((f) => f in raw);
      if (user.role === "KASIR") {
        const allowed = iso === today ? KASIR_TODAY_SHIFT : KASIR_PAST_SHIFT;
        const denied = fields.filter((f) => !allowed.includes(f));
        if (denied.length) throw forbidden(`Kasir tidak bisa mengubah (shift ${no}): ${denied.map((f) => SHIFT_LABEL[f]).join(", ")}.`);
      }
      const data: Prisma.DailySaleShiftUncheckedUpdateInput = {};
      for (const f of SHIFT_MONEY) if (f in raw) data[f] = parseAmount(raw[f], `${SHIFT_LABEL[f]} shift ${no}`, { allowNull: true });
      for (const f of COUNT_FIELDS) if (f in raw) data[f] = parseCount(raw[f], `${SHIFT_LABEL[f]} shift ${no}`);
      updates.push({ shift: no, data, bons: "bons" in raw ? await parseBons(raw.bons) : undefined });
    }

    const saved = await prisma.$transaction(async (tx) => {
      const clearDay = Object.fromEntries([...MONEY_FIELDS, ...COUNT_FIELDS].map((f) => [f, null]));
      const row = await tx.dailySale.upsert({
        where: { date },
        create: { date, createdById: user.id, updatedById: user.id },
        // Pisah per shift: angka gabungan dikosongkan supaya tidak terhitung dua kali.
        update: { ...(mode === "gabungan" ? clearDay : {}), updatedById: user.id },
      });
      if (mode === "gabungan") await tx.dailyStaffBon.deleteMany({ where: { dailySaleId: row.id, shift: 0 } });
      // Tanggal per shift selalu punya kedua baris shift (yang belum diisi tetap kosong).
      for (const no of [1, 2]) {
        const u = updates.find((x) => x.shift === no);
        await tx.dailySaleShift.upsert({
          where: { dailySaleId_shift: { dailySaleId: row.id, shift: no } },
          create: { dailySaleId: row.id, shift: no, ...(u?.data as Prisma.DailySaleShiftUncheckedCreateInput | undefined) },
          update: u?.data ?? {},
        });
        if (u?.bons) {
          await tx.dailyStaffBon.deleteMany({ where: { dailySaleId: row.id, shift: no } });
          if (u.bons.length) await tx.dailyStaffBon.createMany({ data: u.bons.map((b) => ({ ...b, shift: no, dailySaleId: row.id })) });
        }
      }
      const after = await tx.dailySale.findUniqueOrThrow({ where: { id: row.id }, include });
      await logAudit(tx, {
        userId: user.id, tableName: "daily_sales", recordId: iso,
        action: existing ? "UPDATE" : "CREATE", before: existing ?? undefined, after,
      });
      return after;
    });
    return serializeDay(iso, saved, toNum0(s.cashDiffThreshold));
  }

  // ---------- gabungan ----------
  if (!sent.length) throw badRequest("Tidak ada data yang dikirim.");
  if (mode === "shift") throw badRequest("Tanggal ini diisi per shift. Isi angka di kolom shift 1 / shift 2.");

  if (user.role === "KASIR") {
    const allowed = iso === today ? KASIR_TODAY_FIELDS : KASIR_PAST_FIELDS;
    const denied = sent.filter((f) => !allowed.includes(f));
    if (denied.length) {
      throw forbidden(`Kasir tidak bisa mengubah: ${denied.map((f) => FIELD_LABEL[f]).join(", ")}.`);
    }
  }

  const data: Prisma.DailySaleUncheckedCreateInput = { date };
  for (const f of MONEY_FIELDS) if (f in body) data[f] = parseAmount(body[f], FIELD_LABEL[f], { allowNull: true });
  for (const f of COUNT_FIELDS) if (f in body) data[f] = parseCount(body[f], FIELD_LABEL[f]);
  const bons = "bons" in body ? await parseBons(body.bons) : undefined;

  const saved = await prisma.$transaction(async (tx) => {
    const { date: _d, ...updates } = data;
    const row = await tx.dailySale.upsert({
      where: { date },
      create: { ...data, createdById: user.id, updatedById: user.id },
      update: { ...updates, updatedById: user.id },
    });
    if (bons) {
      await tx.dailyStaffBon.deleteMany({ where: { dailySaleId: row.id, shift: 0 } });
      if (bons.length) await tx.dailyStaffBon.createMany({ data: bons.map((b) => ({ ...b, dailySaleId: row.id })) });
    }
    const after = await tx.dailySale.findUniqueOrThrow({ where: { id: row.id }, include });
    await logAudit(tx, {
      userId: user.id, tableName: "daily_sales", recordId: iso,
      action: existing ? "UPDATE" : "CREATE", before: existing ?? undefined, after,
    });
    return after;
  });
  return serializeDay(iso, saved, toNum0(s.cashDiffThreshold));
}

/** Admin/owner memverifikasi realisasi; setelah ini kasir tidak bisa mengubah tanggal itu. */
export async function verifyDay(user: SessionUser, iso: string) {
  const s = await getActiveSettings();
  assertDateOpen(s, iso);
  const existing = await prisma.dailySale.findUnique({ where: { date: fromISODate(iso) }, include });
  if (!existing) throw notFound("Omzet tanggal ini belum diisi.");
  const saved = await prisma.$transaction(async (tx) => {
    const row = await tx.dailySale.update({
      where: { id: existing.id },
      data: { verifiedAt: new Date(), verifiedById: user.id },
      include,
    });
    await logAudit(tx, { userId: user.id, tableName: "daily_sales", recordId: iso, action: "VERIFY", before: existing, after: row });
    return row;
  });
  return serializeDay(iso, saved, toNum0(s.cashDiffThreshold));
}
