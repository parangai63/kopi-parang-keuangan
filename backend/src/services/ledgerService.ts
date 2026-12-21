import { Prisma, Setting } from "@prisma/client";
import prisma from "../prismaClient";
import { BULAN, carryForwardOpening, compute } from "../engine/engine";
import { computeProvisional, Provisional } from "../engine/provisional";
import { EngineInput, EngineResult, OpenPayable } from "../engine/types";
import { fromISODate, monthOf, toISODate, todayJakarta, yearOf } from "../utils/dates";
import { badRequest } from "../utils/httpError";
import { toNum, toNum0 } from "../utils/money";
import { getActiveSettings, getFirstFiscalYear, getSettingsForYear, toEngineSettings } from "./settingsService";
import { dailyInclude, toEngineDay } from "./dailyMapping";
import { journalPairs } from "../utils/journalPairs";
import { RENT_CREDIT, RENT_DEBIT } from "../engine/rent";

/**
 * K10 (pelunasan Utang Usaha mengikuti asal tagihannya) hanya untuk jurnal yang dicatat sejak rilisnya, supaya
 * baris arus kas laporan yang sudah ada tidak bergeser (keputusan 20 Des 2026).
 */
export const CASH_FLOW_BY_SOURCE_FROM = new Date("2026-12-20T00:30:52Z");

type Db = Prisma.TransactionClient | typeof prisma;

/**
 * Memuat seluruh data tahun buku aktif dari database ke bentuk input mesin hitung.
 *
 * Hanya jurnal UMUM yang belum dibatalkan yang dimuat. Jurnal OTOMATIS/PENYESUAIAN
 * selalu dibuat ulang oleh mesin dari daily_sales, aset, tax_filings, dan
 * ops_monthly_figures — baris sistem yang dibekukan saat tutup buku hanya arsip.
 *
 * Volume per tahun kecil (±1.500 jurnal, 365 hari), jadi dihitung di memori
 * server; target spesifikasi "5.000 jurnal < 2 detik" tetap terpenuhi.
 */
/** Sewa otomatis aktif bila harga, bulan mulai, pihak, dan kedua akunnya ada. Tagihan dibuat s.d. hari ini (WIB). */
async function rentSettings(db: Db, s: Setting, accounts: { name: string; isActive: boolean }[]) {
  if (s.rentAnnual <= 0n || s.rentStartMonth < 1 || !s.rentPartyId) return {};
  if (![RENT_DEBIT, RENT_CREDIT].every((n) => accounts.some((a) => a.name === n))) return {};
  const party = await db.party.findUnique({ where: { id: s.rentPartyId } });
  if (!party) return {};
  return {
    rent: { annual: toNum0(s.rentAnnual), startMonth: s.rentStartMonth, dueDay: s.rentDueDay, party: party.name, through: todayJakarta() },
  };
}

export async function loadEngineInput(db: Db = prisma, settingsArg?: Setting, closedMonthOverride?: number): Promise<EngineInput> {
  const s = settingsArg ?? (await getActiveSettings(db));
  const Y = s.fiscalYear;
  const from = new Date(Date.UTC(Y, 0, 1));
  const to = new Date(Date.UTC(Y + 1, 0, 1));
  const firstYear = await getFirstFiscalYear(db);
  const opening = Y > firstYear ? await openingFromPreviousYear(db, Y) : null;

  const [accounts, daily, entries, assets, filings, ops] = await Promise.all([
    db.account.findMany({ orderBy: { code: "asc" } }),
    db.dailySale.findMany({
      where: { date: { gte: from, lt: to } },
      include: dailyInclude,
      orderBy: { date: "asc" },
    }),
    db.journalEntry.findMany({
      where: { kind: "UMUM", voidedAt: null, date: { gte: from, lt: to } },
      include: { lines: { include: { account: true } }, event: true, party: true },
      orderBy: [{ date: "asc" }, { id: "asc" }],
    }),
    // Aset yang diperoleh sesudah tahun ini belum ada di tahun ini.
    db.fixedAsset.findMany({ where: { voidedAt: null, acquiredOn: { lt: to } }, orderBy: [{ acquiredOn: "asc" }, { id: "asc" }] }),
    db.taxFiling.findMany({ where: { year: Y } }),
    db.opsMonthlyFigure.findMany({ where: { year: Y } }),
  ]);

  return {
    settings: { ...toEngineSettings(s, closedMonthOverride), firstYear, ...(await rentSettings(db, s, accounts)) },
    accounts: accounts.map((a) => ({
      code: a.code,
      name: a.name,
      group: a.group,
      normal: a.normalSide,
      cashCategory: a.cashCategory,
      cashFlowLine: a.cashFlowLine,
      // Tahun pertama: saldo awal yang diinput di Daftar Akun. Tahun berikutnya: saldo akhir tahun sebelumnya.
      openingBalance: opening ? opening.balances[a.name] ?? 0 : toNum0(a.openingBalance),
    })),
    // Tanggal per shift masuk sebagai gabungan kedua shift (+ rincian shift untuk calcDay).
    daily: daily.map((d) => toEngineDay(toISODate(d.date), d)),
    // Jurnal multi-baris dipecah menjadi beberapa pasangan debet–kredit dengan nomor bukti yang sama.
    journal: entries.flatMap((e) => journalPairs(e.voucherNo, e.lines).map((p) => ({
        id: e.id,
        voucherNo: e.voucherNo,
        date: toISODate(e.date),
        debit: p.debit.name,
        credit: p.credit.name,
        amount: toNum0(p.amount),
        description: e.description,
        event: e.event?.name ?? "",
        party: e.party?.name ?? "",
        receiptNo: e.receiptNo ?? "",
        dueDate: e.dueDate ? toISODate(e.dueDate) : null,
        ...(e.sourceType ? { sourceType: e.sourceType, sourceRef: e.sourceRef ?? "" } : {}),
        ...(e.createdAt < CASH_FLOW_BY_SOURCE_FROM ? { legacyCashFlow: true } : {}),
      }))),
    assets: assets.map((a) => ({
      id: a.id,
      name: a.name,
      acquiredOn: toISODate(a.acquiredOn),
      cost: toNum0(a.cost),
      usefulLifeYears: a.usefulLifeYears,
    })),
    taxFilings: Object.fromEntries(
      filings.map((f) => [f.month, { pbjtPaid: toNum(f.pbjtPaid), reportedRevenue: toNum(f.reportedRevenue) }]),
    ),
    ops: Object.fromEntries(
      ops.map((o) => [
        o.month,
        { stockValue: toNum(o.stockValue), purchasesTotal: toNum(o.purchasesTotal), salesTotal: toNum(o.salesTotal) },
      ]),
    ),
    openPayables: opening?.openPayables,
  };
}

/**
 * Saldo awal 1 Januari tahun Y = saldo akhir 31 Desember tahun Y−1, dihitung ulang setiap kali (tidak disimpan),
 * supaya perbaikan di tahun sebelumnya (mis. Desember dibuka kembali) otomatis terbawa.
 * Tahun Y−1 dihitung s.d. Desember walau belum semua bulannya ditutup: selama itu saldo awal Y bersifat sementara,
 * dan bulan di tahun Y tidak bisa ditutup sebelum Desember Y−1 ditutup (closingService).
 */
export async function openingFromPreviousYear(db: Db, year: number): Promise<{ balances: Record<string, number>; openPayables: OpenPayable[] }> {
  const prev = await getSettingsForYear(year - 1, db);
  if (!prev) throw new Error(`Tahun buku ${year - 1} tidak ditemukan; saldo awal ${year} tidak bisa dihitung.`);
  const { result } = await computeLedger(db, { settings: prev, closedMonth: 12 });
  return { balances: carryForwardOpening(result), openPayables: result.openPayables };
}

/** Hitung semua laporan untuk tahun buku aktif. */
export async function computeLedger(
  db: Db = prisma,
  opts: { settings?: Setting; closedMonth?: number } = {},
): Promise<{ settings: Setting; result: EngineResult }> {
  const settings = opts.settings ?? (await getActiveSettings(db));
  const input = await loadEngineInput(db, settings, opts.closedMonth);
  return { settings, result: compute(input) };
}

/**
 * Untuk halaman laporan. Tanpa `asOf` = laporan resmi s.d. bulan tutup buku. Dengan `asOf` = laporan SEMENTARA
 * per tanggal itu, hanya untuk bulan yang belum ditutup (bulan yang sudah ditutup punya laporan resmi).
 */
export async function computeReport(asOf?: string): Promise<{ settings: Setting; result: EngineResult; provisional: Provisional | null }> {
  if (!asOf) return { ...(await computeLedger()), provisional: null };
  const settings = await getActiveSettings();
  fromISODate(asOf);
  const today = todayJakarta();
  if (yearOf(asOf) !== settings.fiscalYear) throw badRequest(`Tanggal harus di tahun buku ${settings.fiscalYear}.`);
  if (asOf > today) throw badRequest("Tanggal laporan sementara tidak boleh melewati hari ini.");
  if (monthOf(asOf) <= settings.closedMonth) {
    throw badRequest(`${BULAN[monthOf(asOf) - 1]} ${settings.fiscalYear} sudah ditutup. Buka laporan resminya.`);
  }
  return { settings, ...computeProvisional(await loadEngineInput(prisma, settings), asOf, today) };
}
