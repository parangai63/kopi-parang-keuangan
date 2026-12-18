// Ekspor laporan ke Excel (.xlsx) dan PDF dengan kop Kopi Parang, periode, dan tanggal cetak
// (spesifikasi: Kebutuhan non-fungsional → Ekspor). Pola sama dengan Parang-ops.
import * as XLSX from "xlsx";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import { LOGO_PARANG_HITAM_DATA_URI } from "./logoData";

export interface ExportColumn {
  header: string;
  key: string;
  /** rata kanan untuk kolom angka di PDF */
  numeric?: boolean;
}

export interface ExportSpec {
  filename: string;
  title: string;
  period: string;
  columns: ExportColumn[];
  /** kunci `__style` (opsional): "h" | "sum" | "grand" → baris dicetak tebal di PDF */
  rows: Record<string, unknown>[];
}

/** Beberapa laporan dalam satu file: Excel = satu sheet per laporan, PDF = satu halaman baru per laporan. */
export interface ExportBundle {
  filename: string;
  parts: ExportSpec[];
}

const BOLD_STYLES = ["h", "sum", "grand"];

const stamp = () => new Date().toISOString().slice(0, 10);
const printed = () =>
  new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(new Date());

/**
 * Teks angka format Indonesia ("1.234.567", "(2.500)", "−Rp1.000", "38,5%") → angka asli untuk sel Excel, supaya
 * bisa dijumlah dan dipakai rumus. Teks lain (tanggal, "—", catatan) dikembalikan apa adanya.
 */
export function excelNumber(v: unknown): { v: number; z: string } | null {
  if (typeof v === "number") return Number.isFinite(v) ? { v, z: "#,##0;(#,##0)" } : null;
  if (typeof v !== "string") return null;
  let s = v.trim();
  if (!s) return null;
  let neg = false;
  if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1).trim(); }
  if (/^[-−]/.test(s)) { neg = !neg; s = s.slice(1).trim(); }
  s = s.replace(/^Rp\s?/, "");
  const pct = s.endsWith("%");
  if (pct) s = s.slice(0, -1).trim();
  if (!/^\d{1,3}(\.\d{3})*(,\d+)?$/.test(s) && !/^\d+(,\d+)?$/.test(s)) return null;
  const n = Number(s.replace(/\./g, "").replace(",", ".")) * (neg ? -1 : 1);
  return pct ? { v: n / 100, z: "0.0%" } : { v: n, z: "#,##0;(#,##0)" };
}

function sheetOf(spec: ExportSpec) {
  const aoa: unknown[][] = [
    ["KOPI PARANG"],
    [spec.title],
    [spec.period],
    [`Dicetak ${printed()}`],
    [],
    spec.columns.map((c) => c.header),
    ...spec.rows.map((r) => spec.columns.map((c) => r[c.key] ?? "")),
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  // Kolom angka disimpan sebagai angka (bukan teks), tetap tampil dengan pemisah ribuan dan kurung untuk negatif.
  const headerRow = aoa.length - spec.rows.length - 1;
  spec.rows.forEach((r, i) => {
    spec.columns.forEach((c, j) => {
      if (!c.numeric) return;
      const x = excelNumber(r[c.key]);
      if (!x) return;
      ws[XLSX.utils.encode_cell({ r: headerRow + 1 + i, c: j })] = { t: "n", v: x.v, z: x.z };
    });
  });
  ws["!cols"] = spec.columns.map((c) => ({
    wch: Math.min(Math.max(c.header.length, ...spec.rows.map((r) => String(r[c.key] ?? "").length)) + 2, 48),
  }));
  return ws;
}

const toBundle = (x: ExportSpec | ExportBundle): ExportBundle => ("parts" in x ? x : { filename: x.filename, parts: [x] });

export function exportToExcel(x: ExportSpec | ExportBundle) {
  const b = toBundle(x);
  const wb = XLSX.utils.book_new();
  for (const spec of b.parts) XLSX.utils.book_append_sheet(wb, sheetOf(spec), spec.title.slice(0, 31));
  XLSX.writeFile(wb, `${b.filename}-${stamp()}.xlsx`);
}

const orientationOf = (spec: ExportSpec) => (spec.columns.length > 6 ? "landscape" : "portrait");

function drawPdfPart(doc: jsPDF, spec: ExportSpec) {
  try {
    doc.addImage(LOGO_PARANG_HITAM_DATA_URI, "PNG", 14, 8, 12, 12);
    doc.setFontSize(13);
    doc.setTextColor(43, 29, 20);
    doc.text("KOPI PARANG", 29, 14);
    doc.setFontSize(11);
    doc.text(spec.title, 29, 19.5);
    doc.setFontSize(8.5);
    doc.setTextColor(110);
    doc.text(`${spec.period} · dalam Rupiah · dicetak ${printed()}`, 14, 26);
  } catch {
    doc.setFontSize(13);
    doc.text("KOPI PARANG", 14, 14);
    doc.setFontSize(11);
    doc.text(spec.title, 14, 20);
    doc.setFontSize(8.5);
    doc.setTextColor(110);
    doc.text(`${spec.period} · dalam Rupiah · dicetak ${printed()}`, 14, 25);
  }
  autoTable(doc, {
    startY: 31,
    head: [spec.columns.map((c) => c.header)],
    body: spec.rows.map((r) => spec.columns.map((c) => String(r[c.key] ?? ""))),
    styles: { fontSize: 7.5, cellPadding: 1.6 },
    headStyles: { fillColor: [21, 28, 39] },
    columnStyles: Object.fromEntries(spec.columns.map((c, i) => [i, c.numeric ? { halign: "right" } : {}])),
    margin: { left: 10, right: 10 },
    didParseCell: (d) => {
      if (d.section === "body" && BOLD_STYLES.includes(String(spec.rows[d.row.index]?.__style ?? ""))) d.cell.styles.fontStyle = "bold";
    },
  });
}

export function exportToPdf(x: ExportSpec | ExportBundle) {
  const b = toBundle(x);
  const doc = new jsPDF({ orientation: orientationOf(b.parts[0]) });
  b.parts.forEach((spec, i) => {
    if (i > 0) doc.addPage("a4", orientationOf(spec));
    drawPdfPart(doc, spec);
  });
  doc.save(`${b.filename}-${stamp()}.pdf`);
}
