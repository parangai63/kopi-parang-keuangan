import { BULAN, num, tgl } from "../../utils/format";
import type { ExportBundle, ExportSpec } from "../../utils/exportTable";
import type { PayrollDetail } from "../../types";

const dec = (n: number) => String(n).replace(".", ",");
const periodOf = (d: PayrollDetail) => `${tgl(d.startDate)} – ${tgl(d.endDate)}${d.status === "DRAFT" ? ", DRAF belum disetujui" : ""}`;

/** Rekap semua karyawan. */
export function recapExport(d: PayrollDetail): ExportSpec {
  const cols = [["base", "Gaji pokok"], ["meal", "Uang makan"], ["overtime", "Lembur"], ["bonus", "Bonus"], ["lateCut", "Pot. telat"], ["bonCut", "Pot. bon"], ["net", "Diterima"]] as const;
  const amounts = (a: PayrollDetail["totals"]) => Object.fromEntries(cols.map(([k]) => [k, num(a[k])]));
  return {
    filename: `gaji-${d.year}-${String(d.month).padStart(2, "0")}`, title: `Gaji ${BULAN[d.month - 1]} ${d.year}`, period: periodOf(d),
    columns: [{ header: "Karyawan", key: "name" }, { header: "Masuk", key: "days", numeric: true }, ...cols.map(([key, header]) => ({ header, key, numeric: true }))],
    rows: [
      ...d.rows.map((r) => ({ name: r.name, days: dec(r.attendance.fullDays + r.attendance.halfDays / 2), ...amounts(r.amounts) })),
      { name: "Total", days: "", ...amounts(d.totals), __style: "grand" },
    ],
  };
}

/** Slip per orang: satu halaman PDF atau satu sheet per karyawan. */
export function slipExport(d: PayrollDetail): ExportBundle {
  const { rules } = d;
  return {
    filename: `slip-gaji-${d.year}-${String(d.month).padStart(2, "0")}`,
    parts: d.rows.filter((r) => r.amounts.gross > 0).map((r) => {
      const a = r.attendance, m = r.amounts;
      const paidDays = a.fullDays + a.halfDays / 2 + (rules.sickPaid ? a.sickDays : 0);
      const mealDays = a.fullDays + (rules.halfDayMeal ? a.halfDays : 0);
      const late = rules.lateMode === "PER_MINUTE" ? `${a.lateMinutes} menit` : `${a.lateCount} kali`;
      const lines: [string, string, string?][] = [
        ["Hari masuk", dec(a.fullDays)], ["Setengah hari", dec(a.halfDays)], ["Sakit", dec(a.sickDays)], ["Izin", dec(a.leaveDays)],
        [`Gaji pokok (${dec(paidDays)} hari × ${num(r.rates.dailyRate)})`, num(m.base)],
        [`Uang makan (${mealDays} hari × ${num(r.rates.mealPerDay)})`, num(m.meal)],
        [`Lembur (${dec(a.overtimeHours)} jam × ${num(r.rates.overtimePerHour)})`, num(m.overtime)],
        ["Bonus", num(m.bonus)],
        [`Potongan telat (${late})`, m.lateCut ? `(${num(m.lateCut)})` : "0"],
        ["Potongan bon", m.bonCut ? `(${num(m.bonCut)})` : "0"],
        ["Gaji diterima", num(m.net), "grand"],
      ];
      return {
        filename: "", title: `Slip ${r.name.replace(/[\\/?*[\]:]/g, " ")}`,
        period: `Gaji ${BULAN[d.month - 1]} ${d.year}, ${periodOf(d)}, dibayar ${tgl(d.payDate)}${r.position ? `, ${r.position}` : ""}`,
        columns: [{ header: "Keterangan", key: "k" }, { header: "Jumlah", key: "v", numeric: true }],
        rows: [...lines.map(([k, v, s]) => ({ k, v, ...(s ? { __style: s } : {}) })), ...(r.note ? [{ k: `Catatan: ${r.note}`, v: "" }] : [])],
      };
    }),
  };
}
