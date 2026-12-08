// Uji angka patokan Excel v2 (tutup buku September 2026) terhadap mesin hitung TypeScript,
// plus skenario tutup buku Okt–Nov dengan angka Parang-ops. Padanan scripts/check-patokan.js
// di root repo (yang menguji prototype/engine.js).
// Jalankan: cd backend && npm run check:patokan
import { carryForwardOpening, compute } from "../src/engine/engine";
import type { EngineInput } from "../src/engine/types";
import { compareWithMutasi, readExcelV2 } from "../prisma/excelData";

const fmt = (n: number) => new Intl.NumberFormat("id-ID").format(n);
let fail = 0;
const check = (label: string, got: number, want: number) => {
  const ok = Math.round(got) === want;
  if (!ok) fail++;
  console.log(`${ok ? "OK  " : "BEDA"}  ${label.padEnd(46)} ${fmt(Math.round(got)).padStart(14)}${ok ? "" : `  (harusnya ${fmt(want)})`}`);
};
const flag = (label: string, ok: boolean) => {
  if (!ok) fail++;
  console.log(`${ok ? "OK  " : "BEDA"}  ${label}`);
};

// Data dibaca langsung dari file Excel v2 (skrip migrasi yang sama dengan seed:legacy).
const X = readExcelV2();
console.log("== Impor file Excel v2 ==");
for (const w of X.warnings) console.log(`INFO  ${w}`);
const mutasiDiffs = compareWithMutasi(X);
for (const d of mutasiDiffs.slice(0, 10)) console.log(`BEDA  MUTASI ${d}`);
flag(`Mutasi ${Object.keys(X.mutasi).length} akun × 12 bulan = sheet MUTASI`, mutasiDiffs.length === 0);

console.log("\n== Angka patokan Excel v2 (tutup buku September 2026) ==");
const R = compute(X.input);
const B = R.balanceSheet.closing;
check("Pendapatan bersih Jan–Sep", R.profitLossTotal.netRevenue, 795505902);
check("Laba kotor Jan–Sep", R.profitLossTotal.grossProfit, 456926368);
check("Laba (rugi) bersih Jan–Sep", R.profitLossTotal.netProfit, -54996702);
check("Laba (rugi) bersih Januari", R.profitLoss[1].netProfit, -51148041);
check("Total aset 30 Sep", B.totalAssets, 101739014);
check("Total liabilitas 30 Sep", B.totalLiabilities, 74619781);
check("Total ekuitas 30 Sep", B.totalEquity, 27119233);
check("Kas tunai 30 Sep", B.cashOnHand, 51913400);
check("Kas bank 30 Sep", B.cashInBank, -2739792);
check("Kas warung 30 Sep", B.pettyCash, 4108000);
check("Akumulasi penyusutan 30 Sep", -B.accumulatedDepreciation, 2564119);
check("Omzet bersih per hari buka", R.netRevenuePerOpenDay, 3179317);
for (const c of R.checks.filter((c) => c.level !== "warn")) flag(`Cek: ${c.label}`, c.ok);
const warn = (label: string) => R.checks.find((c) => c.label.startsWith(label))!.diff;
check("Peringatan: hari omzet perlu cek", warn("Hari omzet"), 12);
check("Peringatan: estimasi PBJT kurang bayar", warn("Estimasi PBJT"), 59326181);

console.log("\n== Skenario: tutup buku Oktober & November dengan angka Parang-ops ==");
// Angka contoh, bukan data asli Parang-ops.
const s: EngineInput = readExcelV2().input;
s.settings.closedMonth = 11;
s.ops = {
  10: { stockValue: 12500000, purchasesTotal: 17200000, salesTotal: 33100000 },
  11: { stockValue: 11000000, purchasesTotal: 1000, salesTotal: null },
};
const R2 = compute(s);
const inv = R2.autoJournal.filter((j) => j.isInventoryAdjustment);
check("Saldo Inventori 30 Nov = nilai stok Nov", R2.closingBalance["Inventori"], 11000000);
check("Penyesuaian Okt (Dr Inventori)", inv.find((j) => j.month === 10 && j.debit === "Inventori")?.amount ?? 0, 12500000);
check("Penyesuaian Nov (Cr Inventori)", inv.find((j) => j.month === 11 && j.credit === "Inventori")?.amount ?? 0, 1500000);
check("Laba bersih Jan–Sep tidak berubah", R2.profitLoss.slice(1, 10).reduce((a, p) => a + p.netProfit, 0), -54996702);
check("Pembelian bahan Okt menurut jurnal Keuangan", R2.opsCheck[10].financePurchases, 16798420);
flag("Tanda selisih pembelian: Okt dalam toleransi, Nov melewati", !R2.opsCheck[10].purchaseFlag && R2.opsCheck[11].purchaseFlag);
for (const c of R2.checks.filter((c) => c.level !== "warn")) flag(`Cek: ${c.label}`, c.ok);

console.log("\n== Skenario: tahun buku baru 2027 (saldo awal dari saldo akhir Desember 2026) ==");
const s3: EngineInput = readExcelV2().input;
s3.settings.closedMonth = 12;
const R3 = compute(s3);
const open = carryForwardOpening(R3);
const y2027: EngineInput = {
  ...s3,
  settings: { ...s3.settings, year: 2027, firstYear: 2026, closedMonth: 12 },
  accounts: s3.accounts.map((a) => ({ ...a, openingBalance: open[a.name] })),
  daily: [], journal: [], taxFilings: {}, ops: {},
};
const R4 = compute(y2027);
const B3 = R3.balanceSheet.closing;
const O4 = R4.balanceSheet.opening;
check("Total aset 1 Jan 2027 = 31 Des 2026", O4.totalAssets, Math.round(B3.totalAssets));
check("Total liabilitas 1 Jan 2027 = 31 Des 2026", O4.totalLiabilities, Math.round(B3.totalLiabilities));
check("Total ekuitas 1 Jan 2027 = 31 Des 2026", O4.totalEquity, Math.round(B3.totalEquity));
check("Ekuitas awal (lap. perubahan ekuitas) 2027", R4.equity[1].opening, Math.round(B3.totalEquity));
check("Kas 1 Jan 2027 = kas 31 Des 2026", R4.cashFlow[1].opening, Math.round(R3.cashFlow[12].closing));
check("Saldo awal Prive 2027", open["Prive"], 0);
check("Saldo awal pendapatan cafe 2027", open["Pendapatan Cafe"] ?? 0, 0);
const deprec2027 = R4.assets.reduce((a, x) => a + x.schedule.reduce((p, v) => p + v, 0), 0);
check("Akumulasi penyusutan 31 Des 2027 = 2026 + penyusutan 2027", -R4.balanceSheet.closing.accumulatedDepreciation, -B3.accumulatedDepreciation + deprec2027);
for (const c of R4.checks.filter((c) => c.level !== "warn")) flag(`Cek 2027: ${c.label}`, c.ok);

console.log("\n== Skenario: akun pendapatan tambahan (4103 Pendapatan Merchandise) ==");
const s5: EngineInput = readExcelV2().input;
s5.accounts.push({ code: "4103", name: "Pendapatan Merchandise", group: "PENDAPATAN", normal: "K", cashCategory: "OPERASI", cashFlowLine: "OP1", openingBalance: 0 });
s5.journal.push({
  voucherNo: "TES-4103", date: "2026-03-15", debit: "Kas Tunai", credit: "Pendapatan Merchandise", amount: 1_250_000,
  description: "Jual tumbler", event: "", party: "", receiptNo: "",
});
const R5 = compute(s5);
check("Pendapatan Merchandise Maret di Laba Rugi", R5.profitLoss[3].extraRevenue["Pendapatan Merchandise"], 1250000);
check("Pendapatan bersih Jan–Sep naik 1.250.000", R5.profitLossTotal.netRevenue, 795505902 + 1250000);
check("Laba bersih Jan–Sep naik 1.250.000", R5.profitLossTotal.netProfit, -54996702 + 1250000);
check("Total aset 30 Sep naik 1.250.000", R5.balanceSheet.closing.totalAssets, 101739014 + 1250000);
for (const c of R5.checks.filter((c) => c.level !== "warn")) flag(`Cek: ${c.label}`, c.ok);

console.log(fail ? `\n${fail} angka tidak cocok.` : "\nSemua angka cocok dengan Excel v2, dan skenario Parang-ops, tahun baru & akun pendapatan tambahan lolos.");
process.exit(fail ? 1 : 0);
