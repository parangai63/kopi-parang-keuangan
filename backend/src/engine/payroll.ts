// Hitung gaji harian per periode (spesifikasi Logika 20). Fungsi murni: tanpa database.
// Diterima = gaji pokok + uang makan + lembur + bonus − potongan telat − potongan bon.
import { lastDayOfMonth } from "./engine";

export type LateMode = "NONE" | "PER_EVENT" | "PER_MINUTE";

export interface PayrollRules {
  lateMode: LateMode;
  /** Rp per kejadian atau per menit, sesuai lateMode */
  lateAmount: number;
  /** sakit dengan surat dokter dibayar sebesar tarif harian, tanpa uang makan */
  sickPaid: boolean;
  /** hari yang dihitung setengah tetap mendapat uang makan penuh */
  halfDayMeal: boolean;
}

export interface PayRates {
  dailyRate: number;
  mealPerDay: number;
  overtimePerHour: number;
}

export interface Attendance {
  fullDays: number;
  halfDays: number;
  sickDays: number;
  /** izin: tidak dibayar, dicatat supaya jumlah harinya bisa dicocokkan */
  leaveDays: number;
  lateCount: number;
  lateMinutes: number;
  overtimeHours: number;
  bonus: number;
  bonCut: number;
}

export interface PayAmounts {
  base: number;
  meal: number;
  overtime: number;
  bonus: number;
  lateCut: number;
  /** beban gaji: sebelum potongan bon */
  gross: number;
  bonCut: number;
  /** uang yang diserahkan */
  net: number;
}

export function computePay(rules: PayrollRules, rates: PayRates, a: Attendance): PayAmounts {
  const base = Math.round(rates.dailyRate * (a.fullDays + a.halfDays / 2 + (rules.sickPaid ? a.sickDays : 0)));
  const meal = rates.mealPerDay * (a.fullDays + (rules.halfDayMeal ? a.halfDays : 0));
  const overtime = Math.round(rates.overtimePerHour * a.overtimeHours);
  const lateUnits = rules.lateMode === "PER_EVENT" ? a.lateCount : rules.lateMode === "PER_MINUTE" ? a.lateMinutes : 0;
  // Potongan telat paling banyak sebesar upah yang didapat, jadi gaji tidak pernah minus karena telat.
  const earned = base + meal + overtime + a.bonus;
  const lateCut = Math.min(rules.lateAmount * lateUnits, earned);
  const gross = earned - lateCut;
  return { base, meal, overtime, bonus: a.bonus, lateCut, gross, bonCut: a.bonCut, net: gross - a.bonCut };
}

const addDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const pad2 = (n: number) => String(n).padStart(2, "0");

export const periodDays = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;

/**
 * Periode gaji sebuah bulan: berakhir tanggal 28, mulai sehari setelah gajian sebelumnya. Gajian pertama mulai
 * tanggal 1. Dibayar tanggal 29; bila bulan itu tidak punya tanggal 29, tanggal 28 supaya bebannya tetap di bulan itu.
 */
export function payrollPeriod(year: number, month: number, previousEnd: string | null) {
  const to = `${year}-${pad2(month)}-28`;
  const last = lastDayOfMonth(year, month);
  return {
    from: previousEnd ? addDay(previousEnd) : `${year}-${pad2(month)}-01`,
    to,
    payDate: last < `${year}-${pad2(month)}-29` ? last : `${year}-${pad2(month)}-29`,
  };
}
