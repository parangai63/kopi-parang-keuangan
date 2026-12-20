// Jembatan baca-saja dengan Parang-ops (keputusan 20 Des 2026). Database dan akun tetap terpisah:
// yang menyeberang hanya angka, lewat API dengan kunci rahasia server-ke-server.
import prisma from "../prismaClient";
import { BULAN, calcDay, lastDayOfMonth } from "../engine/engine";
import { MIN_INTEGRATION_KEY_LENGTH } from "../middleware/integrationKey";
import { badRequest, HttpError } from "../utils/httpError";
import { fromISODate, toISODate } from "../utils/dates";
import { decToNum, toNum0 } from "../utils/money";
import { dailyInclude, toEngineDay } from "./dailyMapping";
import { getActiveSettings } from "./settingsService";

/** Satu permintaan paling banyak sekitar tiga bulan. */
const MAX_DAYS = 92;
const DAY_MS = 86_400_000;
const PARANG_OPS_TIMEOUT_MS = 10_000;

// ---------- untuk Parang-ops: pendapatan bersih per rentang tanggal ----------

export interface RevenueForParangOps {
  from: string;
  to: string;
  /** Omzet setelah selisih kas & EDC (kolom "omzet bersih" Omzet Harian), dikurangi PBJT. */
  netRevenue: number;
  /** PBJT atas omzet POS, rumus Logika 9 dengan tarif tahun bukunya. */
  pbjt: number;
  days: number;
  daysWithRevenue: number;
  /** Hari buka yang statusnya belum OK (belum direalisasi, EDC belum settle, selisih tunai). */
  notOkDays: number;
  /** Batas food cost dari Pengaturan tahun buku tanggal `to`. */
  foodCostLimit: number;
  /** Tanggal terakhir bulan terakhir yang sudah ditutup. Null = belum ada. */
  closedThrough: string | null;
}

/**
 * Pendapatan bersih s.d. rupiah untuk tanggal `from`–`to`, dipakai kartu Food Cost % di Dashboard Owner
 * Parang-ops. Dihitung dari Omzet Harian dengan calcDay yang sama dengan mesin. PBJT dihitung dari tarif,
 * bukan dari jurnal pembayaran, supaya bisa untuk rentang yang tidak pas satu bulan. Pendapatan non-kafe
 * dan merchandise (jurnal 41xx) tidak ikut: food cost hanya membandingkan bahan dengan omzet kedai.
 */
export async function revenueForParangOps(from: string, to: string): Promise<RevenueForParangOps> {
  const start = fromISODate(from);
  const end = fromISODate(to);
  const days = Math.round((end.getTime() - start.getTime()) / DAY_MS) + 1;
  if (days < 1) throw badRequest("Tanggal `from` harus sebelum atau sama dengan `to`.");
  if (days > MAX_DAYS) throw badRequest(`Rentang paling panjang ${MAX_DAYS} hari.`);

  const [rows, settings] = await Promise.all([
    prisma.dailySale.findMany({ where: { date: { gte: start, lte: end } }, include: dailyInclude }),
    prisma.setting.findMany({ orderBy: { fiscalYear: "asc" } }),
  ]);
  const byYear = new Map(settings.map((s) => [s.fiscalYear, s]));
  const settingsOf = (year: number) => {
    const s = byYear.get(year);
    if (!s) throw new HttpError(404, `Tahun buku ${year} belum ada di Keuangan.`);
    return s;
  };

  // PBJT dihitung per tahun buku karena tarifnya bisa berbeda.
  const posByYear = new Map<number, number>();
  let revenueBeforeTax = 0;
  let daysWithRevenue = 0;
  let notOkDays = 0;
  for (const row of rows) {
    const iso = toISODate(row.date);
    const year = Number(iso.slice(0, 4));
    const calc = calcDay(toEngineDay(iso, row), toNum0(settingsOf(year).cashDiffThreshold));
    if (calc.totalPos <= 0) continue;
    daysWithRevenue++;
    if (calc.status !== "OK") notOkDays++;
    revenueBeforeTax += calc.netRevenue;
    posByYear.set(year, (posByYear.get(year) ?? 0) + calc.totalPos);
  }
  let pbjt = 0;
  for (const [year, pos] of posByYear) {
    const s = settingsOf(year);
    const rate = decToNum(s.pbjtRate);
    pbjt += Math.round((s.priceIncludesTax ? pos / (1 + rate) : pos) * rate);
  }

  // Tahun ke-2 dst. baru bisa ditutup setelah Desember tahun sebelumnya, jadi tahun terbesar yang
  // punya bulan ditutup menentukan tanggal tutup buku terakhir.
  const lastClosed = [...settings].reverse().find((s) => s.closedMonth > 0);
  return {
    from,
    to,
    netRevenue: revenueBeforeTax - pbjt,
    pbjt,
    days,
    daysWithRevenue,
    notOkDays,
    foodCostLimit: decToNum(settingsOf(Number(to.slice(0, 4))).foodCostLimit),
    closedThrough: lastClosed ? lastDayOfMonth(lastClosed.fiscalYear, lastClosed.closedMonth) : null,
  };
}

// ---------- dari Parang-ops: angka bulanan untuk Tutup Buku ----------

/** Jawaban GET /api/integration/monthly-summary di Parang-ops. */
interface ParangOpsSummary {
  month: string;
  monthEnded: boolean;
  stock: { value: number; basis: "NOW" | "MONTH_END" | "NOW_NO_HISTORY" };
  purchases: { total: number; transactionCount: number };
  sales: { total: number | null; daysInMonth: number; daysCovered: number; overlapping: boolean };
  restock: { outOfStock: number; lowStock: number };
}

export interface OpsFiguresFromParangOps {
  month: number;
  /** Null = jangan dipakai; alasannya di `notes`. */
  stockValue: number | null;
  purchasesTotal: number | null;
  salesTotal: number | null;
  purchaseCount: number;
  /** Penjelasan untuk admin, dalam kalimat. */
  notes: string[];
}

export function isParangOpsConfigured() {
  return Boolean(process.env.KPK_PARANG_OPS_URL) && (process.env.KPK_PARANG_OPS_KEY ?? "").length >= MIN_INTEGRATION_KEY_LENGTH;
}

async function fetchParangOpsSummary(month: string): Promise<ParangOpsSummary> {
  const base = (process.env.KPK_PARANG_OPS_URL ?? "").replace(/\/+$/, "");
  let response: Response;
  try {
    response = await fetch(`${base}/api/integration/monthly-summary?month=${month}`, {
      headers: { "X-Integration-Key": process.env.KPK_PARANG_OPS_KEY ?? "" },
      signal: AbortSignal.timeout(PARANG_OPS_TIMEOUT_MS),
    });
  } catch (error) {
    console.error("fetchParangOpsSummary error:", error);
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    throw new HttpError(502, timedOut ? "Parang-ops tidak menjawab. Coba lagi, atau ketik angkanya." : "Parang-ops tidak bisa dihubungi. Ketik angkanya dulu.");
  }
  const body = (await response.json().catch(() => null)) as { message?: string } | null;
  if (!response.ok) throw new HttpError(502, `Parang-ops menolak: ${body?.message ?? `HTTP ${response.status}`}`);
  return body as ParangOpsSummary;
}

/**
 * Angka Parang-ops untuk wizard Tutup Buku bulan `month` di tahun buku aktif. TIDAK disimpan: admin melihat,
 * boleh mengoreksi, lalu menyimpan lewat saveOpsFigures (tercatat di audit). Nilai stok hanya diberikan bila
 * benar-benar nilai akhir bulan, karena mesin memakainya untuk penyesuaian persediaan.
 */
export async function opsFiguresFromParangOps(month: number): Promise<OpsFiguresFromParangOps> {
  if (!Number.isInteger(month) || month < 1 || month > 12) throw badRequest("Bulan harus 1–12.");
  if (!isParangOpsConfigured()) {
    throw new HttpError(503, "Koneksi ke Parang-ops belum diatur di server (KPK_PARANG_OPS_URL dan KPK_PARANG_OPS_KEY).");
  }
  const s = await getActiveSettings();
  const nm = `${BULAN[month - 1]} ${s.fiscalYear}`;
  const summary = await fetchParangOpsSummary(`${s.fiscalYear}-${String(month).padStart(2, "0")}`);
  const notes: string[] = [];

  let stockValue: number | null = null;
  if (!summary.monthEnded) {
    notes.push(`${nm} belum berakhir, jadi nilai stok akhir belum ada. Ambil lagi setelah bulannya selesai.`);
  } else if (summary.stock.basis !== "MONTH_END") {
    notes.push(`Parang-ops tidak menyimpan nilai stok akhir ${nm}, karena pencatatan nilai harian baru dimulai sesudahnya. Ketik dari hasil stok opname.`);
  } else {
    stockValue = summary.stock.value;
  }

  if (!summary.monthEnded) notes.push(`Total pembelian baru sampai hari ini, belum satu bulan penuh.`);
  if (summary.purchases.transactionCount === 0) notes.push(`Tidak ada pembelian ${nm} yang tercatat di Parang-ops.`);

  const { sales } = summary;
  if (sales.total === null) {
    notes.push(
      sales.overlapping
        ? "Penjualan Majoo dikosongkan: ada file impor di Parang-ops yang tanggalnya tumpang tindih."
        : `Penjualan Majoo dikosongkan: impor di Parang-ops baru mencakup ${sales.daysCovered} dari ${sales.daysInMonth} hari.`,
    );
  }

  return {
    month,
    stockValue,
    purchasesTotal: summary.purchases.total,
    salesTotal: sales.total,
    purchaseCount: summary.purchases.transactionCount,
    notes,
  };
}
