// Uji cadangan Excel format v2 (Reset data → Unduh Excel).
//   1. Data asli file v2 → buat cadangan → baca lagi dengan pembaca impor (excelData.ts, sama dengan seed:legacy)
//      → semua input harus sama dan hasil hitung mesin = angka patokan.
//   2. Skenario besar (tahun kabisat, >3.000 baris jurnal, >18 aset, >6 event, angka Parang-ops) untuk menguji
//      penyisipan baris: input tetap sama setelah dibaca ulang, dan rumus/nama range/grafik ikut bergeser.
// Rumus Excel sendiri tidak dihitung di sini (perlu Excel); yang diuji: semua input ada di sel yang benar dan bisa
// dipulihkan, serta referensi rumus menunjuk ke baris yang benar.
// Jalankan: cd backend && npm run check:backup
import fs from "fs";
import os from "os";
import path from "path";
import JSZip from "jszip";
import { compute } from "../src/engine/engine";
import type { EngineInput } from "../src/engine/types";
import { BackupYearMeta, buildYearWorkbook } from "../src/services/backupExcel/buildWorkbook";
import { ExcelV2, readExcelV2 } from "../prisma/excelData";

const TEMPLATE = fs.readFileSync(path.resolve(__dirname, "../templates/laporan-keuangan-v2.xlsx"));
let fail = 0;
const flag = (label: string, ok: boolean, detail = "") => {
  if (!ok) fail++;
  console.log(`${ok ? "OK  " : "BEDA"}  ${label}${ok || !detail ? "" : `  → ${detail}`}`);
};

function metaFrom(X: ExcelV2, input: EngineInput): BackupYearMeta {
  return {
    businessName: "Kopi Parang",
    revenueTarget: X.revenueTarget,
    receiptRequiredFrom: 100000,
    preparedBy: "",
    approvedBy: "",
    limits: X.limits,
    accountMeta: X.accountMeta,
    openingDetails: X.openingDetails,
    events: Object.entries(X.eventNotes).map(([name, notes]) => ({ name, startDate: null, notes, log: [] })),
    parties: [],
    journalLog: input.journal.map((j) => ({ ...j, dueDate: null, voidedAt: null })),
    voidedAssets: [],
    taxFilings: [],
    ops: [],
    closings: [],
    reconciliations: [{ date: "2026-09-30", account: "Kas Bank", bookBalance: -2740000, actualBalance: 100000, note: "uji" }],
    reportNotes: [],
    generatedAt: "uji",
  };
}

/** Bangun cadangan, tulis ke file sementara, lalu baca lagi dengan pembaca impor. */
async function roundtrip(name: string, input: EngineInput, meta: BackupYearMeta) {
  const buf = await buildYearWorkbook(TEMPLATE, input, meta);
  const file = path.join(os.tmpdir(), `kpk-cadangan-${name}.xlsx`);
  fs.writeFileSync(file, buf);
  return { buf, file, back: readExcelV2(file) };
}

const strip = <T extends object>(o: T, ...keys: string[]) =>
  Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k))) as Partial<T>;
function same(label: string, a: unknown, b: unknown) {
  const x = JSON.stringify(a);
  const y = JSON.stringify(b);
  let detail = "";
  if (x !== y) {
    const i = [...x].findIndex((ch, k) => ch !== y[k]);
    detail = `…${x.slice(Math.max(0, i - 60), i + 60)}  vs  …${y.slice(Math.max(0, i - 60), i + 60)}`;
  }
  flag(label, x === y, detail);
}

function compareInputs(src: EngineInput, back: ExcelV2, meta: BackupYearMeta) {
  const b = back.input;
  const pick = (s: EngineInput["settings"]) => [s.year, s.closedMonth, s.pbjtRate, s.priceIncludesTax, s.accruePbjt];
  same("Pengaturan", pick(src.settings), pick(b.settings));
  same("Target & batas rasio", [meta.revenueTarget, meta.limits], [back.revenueTarget, back.limits]);
  same(
    `Akun (${src.accounts.length}) + saldo awal`,
    src.accounts.map((a) => ({ ...a, openingBalance: a.code === "3101" ? 0 : a.openingBalance })),
    b.accounts,
  );
  same("Pos laporan & keterangan akun", meta.accountMeta, back.accountMeta);
  same(`Rincian saldo awal per pihak (${meta.openingDetails.length})`, meta.openingDetails, back.openingDetails);
  const day = (d: EngineInput["daily"][number]) => ({ ...strip(d, "bons"), bon: d.bons.reduce((s, x) => s + x.amount, 0) });
  same(`Omzet harian (${src.daily.length} hari)`, src.daily.map(day), b.daily.map(day));
  same(`Jurnal UMUM (${src.journal.length})`, src.journal.map((j) => strip(j, "id", "receiptNo")), b.journal.map((j) => strip(j, "id", "receiptNo")));
  same(`Aset tetap (${src.assets.length})`, src.assets.map((a) => strip(a, "id")), b.assets.map((a) => strip(a, "id")));
  same("SSPD (omzet dilaporkan, PBJT dibayar)", src.taxFilings, b.taxFilings);
  const notes = Object.fromEntries(meta.events.filter((e) => e.notes).map((e) => [e.name, e.notes]));
  same("Keterangan event", notes, back.eventNotes);
}

function compareResults(label: string, a: EngineInput, b: EngineInput) {
  const R1 = compute(a);
  const R2 = compute(b);
  same(`${label}: saldo akhir semua akun`, R1.closingBalance, R2.closingBalance);
  same(`${label}: laba rugi per bulan`, R1.profitLoss, R2.profitLoss);
  return R2;
}

async function sheetXml(buf: Buffer, name: string) {
  const zip = await JSZip.loadAsync(buf);
  const wb = await zip.file("xl/workbook.xml")!.async("string");
  const rels = await zip.file("xl/_rels/workbook.xml.rels")!.async("string");
  const rid = new RegExp(`<sheet\\b[^>]*name="${name.replace(/'/g, "&apos;")}"[^>]*r:id="([^"]+)"`).exec(wb)![1];
  const target = new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)![1];
  return { wb, sheet: await zip.file(`xl/${target}`)!.async("string"), zip };
}

async function main() {
  console.log("== 1. Data asli file Excel v2 ==");
  const X = readExcelV2();
  const meta = metaFrom(X, X.input);
  const { buf, back } = await roundtrip("v2", X.input, meta);
  compareInputs(X.input, back, meta);
  const R = compareResults("Hasil hitung", X.input, back.input);
  const P = R.profitLossTotal;
  flag("Patokan: pendapatan bersih Jan–Sep 795.505.902", Math.round(P.netRevenue) === 795505902);
  flag("Patokan: laba bersih Jan–Sep −54.996.702", Math.round(P.netProfit) === -54996702);
  flag("Patokan: total aset 101.739.014", Math.round(R.balanceSheet.closing.totalAssets) === 101739014);
  const { wb, zip } = await sheetXml(buf, "JURNAL");
  flag("Nama range tetap (J_NOM s.d. baris 3004)", wb.includes("JURNAL!$E$5:$E$3004"));
  flag("Hitung ulang saat dibuka (fullCalcOnLoad)", /<calcPr[^>]*fullCalcOnLoad="1"/.test(wb));
  flag("Grafik tetap 4", Object.keys(zip.files).filter((p) => /^xl\/charts\/chart\d+\.xml$/.test(p)).length === 4);
  flag("Sheet LAMPIRAN ditambahkan", ["LAMPIRAN JURNAL", "LAMPIRAN BON", "LAMPIRAN DATA LAIN"].every((n) => wb.includes(`name="${n}"`)));
  const sst = await zip.file("xl/sharedStrings.xml")!.async("string");
  flag("Teks data template tidak terbawa (shared strings diringkas)", !sst.includes("Tagihan maintenance Kopi Parang"));
  console.log(`      ukuran file: ${(buf.length / 1024).toFixed(0)} KB`);

  console.log("\n== 2. Skenario besar: 2028 (kabisat), >3.000 jurnal, >18 aset, >6 event, Parang-ops ==");
  const base = readExcelV2().input;
  const to2028 = (iso: string) => iso.replace(/^2026-/, "2028-");
  const extraEvents = ["Event Uji A", "Event Uji B", "Event Uji C", "Event Uji D"];
  const extraJournals = Array.from({ length: 2000 }, (_, i) => {
    const j = base.journal[i % base.journal.length];
    return { ...j, voucherNo: `JU-${String(5000 + i).padStart(4, "0")}`, event: i < extraEvents.length ? extraEvents[i] : j.event };
  });
  const big: EngineInput = {
    ...base,
    settings: { ...base.settings, year: 2028, firstYear: 2028, closedMonth: 11 },
    daily: [...base.daily.map((d) => ({ ...d, date: to2028(d.date) })), {
      date: "2028-02-29", cashPos: 1000000, edcPos: 2000000, cashShift1: 400000, cashShift2: 600000, edcSettled: 2000000,
      compliment: 0, ownerBill: 0, itemsSold: 10, transactions: 5, bons: [{ party: "Bon karyawan (data Excel)", amount: 25000 }],
    }].sort((a, b) => a.date.localeCompare(b.date)),
    // Urut tanggal seperti dari database (ledgerService): JURNAL disusun per bulan dengan urutan ini.
    journal: [...base.journal, ...extraJournals].map((j) => ({ ...j, date: to2028(j.date) })).sort((a, b) => a.date.localeCompare(b.date)),
    assets: [
      ...base.assets.map((a) => ({ ...a, acquiredOn: to2028(a.acquiredOn) })),
      ...Array.from({ length: 25 }, (_, i) => ({ name: `Aset uji ${i + 1}`, acquiredOn: "2027-06-15", cost: 1200000 + i * 1000, usefulLifeYears: 4 })),
    ],
    ops: { 10: { stockValue: 12500000, purchasesTotal: 17200000, salesTotal: 33100000 } },
  };
  const bigMeta = { ...metaFrom(X, big), openingDetails: [] };
  const rt = await roundtrip("2028", big, bigMeta);
  compareInputs(big, rt.back, bigMeta);
  // Penyesuaian persediaan (Parang-ops) tertulis sebagai angka di JURNAL, tapi pembaca impor hanya mengambil UMUM:
  // hasil hitung dibandingkan dengan input yang sama + ops.
  compareResults("Hasil hitung", big, { ...rt.back.input, ops: big.ops });
  const nJ = big.journal.length + 96 + 1;
  const lastJ = 4 + nJ + 500;
  const j2 = await sheetXml(rt.buf, "JURNAL");
  flag(`JURNAL diperluas: J_NOM s.d. baris ${lastJ}`, j2.wb.includes(`JURNAL!$E$5:$E$${lastJ}`));
  flag(`Filter & validasi JURNAL s.d. baris ${lastJ}`, j2.sheet.includes(`<autoFilter ref="A4:R${lastJ}"`) && j2.sheet.includes(`sqref="C5:D${lastJ}"`));
  flag("Penyesuaian persediaan Oktober tertulis", j2.sheet.includes("AUTO-2028-10-INV"));
  const asetK = big.assets.length - 18;
  flag(`Penyusutan otomatis merujuk TOTAL aset baris ${25 + asetK}`, j2.sheet.includes(`&apos;ASET TETAP&apos;!$H$${25 + asetK}:$S$${25 + asetK}`));
  flag("Rumus jurnal otomatis merujuk OMZET HARIAN s.d. baris 370", j2.sheet.includes("&apos;OMZET HARIAN&apos;!$Q$5:$Q$370"));
  const a2 = await sheetXml(rt.buf, "ASET TETAP");
  flag(`ASET TETAP: TOTAL di baris ${25 + asetK} menjumlah D6:D${24 + asetK}`, a2.sheet.includes(`<c r="D${25 + asetK}"`) && a2.sheet.includes(`SUM(D6:D${24 + asetK})`));
  const comments = await a2.zip.file("xl/comments17.xml")!.async("string");
  flag(`Komentar aset lama ikut pindah ke B${24 + asetK}`, comments.includes(`ref="B${24 + asetK}"`));
  const dash = await sheetXml(rt.buf, "DASHBOARD");
  flag("DASHBOARD merujuk baris aset yang bergeser", dash.sheet.includes(`&apos;ASET TETAP&apos;!D${27 + asetK}`) && dash.sheet.includes(`&apos;ASET TETAP&apos;!D${24 + asetK}`));
  const nEvents = new Set(big.journal.map((j) => j.event).filter(Boolean)).size;
  const evLast = 4 + nEvents;
  const charts = await Promise.all(Object.keys(j2.zip.files).filter((p) => /^xl\/charts\/chart\d+\.xml$/.test(p)).map((p) => j2.zip.file(p)!.async("string")));
  flag(`Grafik event merujuk B5:B${evLast} (${nEvents} event)`, charts.some((c) => c.includes(`&apos;ANALISIS EVENT&apos;!$B$5:$B$${evLast}`)));
  const ev = await sheetXml(rt.buf, "ANALISIS EVENT");
  flag(`TOTAL EVENT menjumlah D5:D${evLast}`, ev.sheet.includes(`SUM(D5:D${evLast})`));
  const om = await sheetXml(rt.buf, "OMZET HARIAN");
  flag("OMZET HARIAN 366 hari (A370 = 31 Des 2028)", om.sheet.includes(`<c r="A370"`) && om.sheet.includes(`<v>${Date.UTC(2028, 11, 31) / 86400000 + 25569}</v>`));
  const rk = await sheetXml(rt.buf, "REKAP OMZET");
  flag("REKAP OMZET merujuk OMZET HARIAN s.d. baris 370", rk.sheet.includes("&apos;OMZET HARIAN&apos;!$E$5:$E$370") && !rk.sheet.includes("$E$369"));
  console.log(`      ukuran file: ${(rt.buf.length / 1024).toFixed(0)} KB · ${rt.file}`);

  console.log("\n== 3. Akun tambahan di sheet LABA RUGI ==");
  const x3 = readExcelV2();
  const extra: [string, string, "PENDAPATAN" | "BEBAN", string][] = [
    ["4103", "Pendapatan Merchandise", "PENDAPATAN", "OP1"], ["4104", "Penjualan Biji Kopi", "PENDAPATAN", "OP1"],
    ["6112", "Biaya Uji", "BEBAN", "OP6"], ["7102", "Bunga Uji", "PENDAPATAN", "OP2"], ["7202", "Denda Uji", "BEBAN", "OP2"],
  ];
  for (const [code, name, group, cashFlowLine] of extra) {
    x3.input.accounts.push({ code, name, group, normal: group === "BEBAN" ? "D" : "K", cashCategory: "OPERASI", cashFlowLine, openingBalance: 0 });
    x3.accountMeta[code] = { reportLine: null, description: null };
    x3.input.journal.push({
      ...x3.input.journal[0], voucherNo: `UJI-${code}`, date: "2026-09-10", event: "", amount: Number(code) * 100,
      debit: group === "BEBAN" ? name : "Kas Tunai", credit: group === "BEBAN" ? "Kas Tunai" : name,
    });
  }
  x3.input.accounts.sort((a, b) => a.code.localeCompare(b.code));
  const r3 = await roundtrip("akun", x3.input, metaFrom(x3, x3.input));
  compareResults("Hasil hitung", x3.input, r3.back.input);
  const pl = (await sheetXml(r3.buf, "LABA RUGI")).sheet;
  flag("Akun 41xx: baris 9–10, dijumlah di pendapatan kotor (baris 11)", pl.includes("&quot;Pendapatan Merchandise&quot;") && pl.includes("<f>N(O7)+N(O8)+N(O9)+N(O10)</f>"));
  flag("Akun 61xx: baris 35, dijumlah di total beban usaha (baris 36)", pl.includes("+N(O34)+N(O35)</f>"));
  flag("Persen akun tambahan dibagi pendapatan bersih (O13)", pl.includes("IFERROR(O9/O13,") && pl.includes("IFERROR(O35/O13,"));
  flag("Akun 71xx & 72xx ikut baris lain-lain", pl.includes("&quot;Bunga Uji&quot;") && pl.includes("&quot;Denda Uji&quot;"));
  console.log(`      ${r3.file}`);

  console.log(fail ? `\n${fail} pemeriksaan BEDA.` : "\nSemua pemeriksaan cocok.");
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
