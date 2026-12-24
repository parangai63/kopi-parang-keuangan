// Uji angka patokan Excel v2 (tutup buku September 2026) terhadap mesin hitung TypeScript,
// plus skenario tutup buku Okt–Nov dengan angka Parang-ops. Padanan scripts/check-patokan.js
// di root repo (yang menguji prototype/engine.js).
// Jalankan: cd backend && npm run check:patokan
import { carryForwardOpening, compute } from "../src/engine/engine";
import { computeProvisional } from "../src/engine/provisional";
import { cashBalanceAt } from "../src/engine/cashBalance";
import type { EngineInput } from "../src/engine/types";
import { compareWithMutasi, readExcelV2 } from "../prisma/excelData";
import { applyMaturity, carryForwardParties, OpeningItem, splitMaturity, partyAccountKind, partyBalancesAt } from "../src/engine/partyBalance";
import { Attendance, computePay, payrollPeriod } from "../src/engine/payroll";
import { expectsReceipt, hasReceipt } from "../src/utils/receipt";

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

console.log("\n== Skenario: akun tambahan (merchandise 4103, beban 6112, lain-lain 7102 & 7202) ==");
const sx: EngineInput = readExcelV2().input;
const extra = (code: string, name: string, group: "PENDAPATAN" | "BEBAN", cashFlowLine: string) =>
  ({ code, name, group, normal: group === "BEBAN" ? "D" : "K", cashCategory: "OPERASI", cashFlowLine, openingBalance: 0 }) as EngineInput["accounts"][number];
sx.accounts.push(
  extra("4103", "Pendapatan Merchandise", "PENDAPATAN", "OP1"), extra("6112", "Biaya Uji", "BEBAN", "OP6"),
  extra("7102", "Bunga Uji", "PENDAPATAN", "OP2"), extra("7202", "Denda Uji", "BEBAN", "OP2"),
);
const jx = (debit: string, credit: string, amount: number) => sx.journal.push({ ...sx.journal[0], voucherNo: `UJI-${credit}`, date: "2026-09-10", debit, credit, amount, event: "" });
jx("Kas Tunai", "Pendapatan Merchandise", 1000000);
jx("Biaya Uji", "Kas Tunai", 200000);
jx("Kas Tunai", "Bunga Uji", 50000);
jx("Denda Uji", "Kas Tunai", 30000);
const RX = compute(sx);
const PX = RX.profitLossTotal;
check("Merchandise tampil sebagai pendapatan", PX.extraRevenue["Pendapatan Merchandise"], 1000000);
check("Pendapatan kotor naik 1.000.000", PX.grossRevenue - R.profitLossTotal.grossRevenue, 1000000);
check("Laba kotor naik 1.000.000", PX.grossProfit - R.profitLossTotal.grossProfit, 1000000);
check("Beban usaha naik 200.000", PX.totalOpex - R.profitLossTotal.totalOpex, 200000);
check("Laba bersih naik 820.000", PX.netProfit - R.profitLossTotal.netProfit, 820000);
check("Laba di Neraca = laba di Laba Rugi", RX.balanceSheet.closing.currentYearProfit, Math.round(PX.netProfit));
check("PBJT tidak berubah", RX.tax[9].pbjtDue - R.tax[9].pbjtDue, 0);
for (const c of RX.checks.filter((c) => c.level !== "warn")) flag(`Cek: ${c.label}`, c.ok);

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

console.log("\n== Skenario: alat lama (dibeli sebelum 2026) lewat saldo awal ==");
const old = readExcelV2().input;
old.assets.push(
  { name: "Mesin kopi", acquiredOn: "2024-03-10", cost: 48000000, usefulLifeYears: 4 }, // Apr 2024–Des 2025 = 21 bulan
  { name: "Kulkas tua", acquiredOn: "2018-05-01", cost: 6000000, usefulLifeYears: 5 }, // sudah habis disusutkan
);
for (const a of old.accounts) {
  if (a.name === "Peralatan") a.openingBalance = 54000000;
  if (a.name === "Akumulasi Penyusutan Peralatan") a.openingBalance = 21000000 + 6000000;
}
const RO = compute(old);
const asset = (n: string) => RO.assets.find((a) => a.name === n)!;
check("Mesin kopi: akumulasi s.d. 31 Des 2025", asset("Mesin kopi").priorAccumulated, 21000000);
check("Mesin kopi: nilai buku 30 Sep 2026", asset("Mesin kopi").bookValue, 18000000);
check("Kulkas tua: nilai buku", asset("Kulkas tua").bookValue, 0);
check("Laba bersih turun sebesar penyusutan mesin Jan–Sep", RO.profitLossTotal.netProfit, -54996702 - 9000000);
check("Total aset naik sebesar nilai buku", RO.balanceSheet.closing.totalAssets, 101739014 + 18000000);
for (const c of RO.checks.filter((c) => c.level !== "warn" || c.label.startsWith("Saldo awal aset"))) flag(`Cek alat lama: ${c.label}`, c.ok);

console.log("\n== Skenario: Cocokkan Saldo (saldo kas per tanggal) ==");
const cb = readExcelV2().input;
for (const name of ["Kas Tunai", "Kas Bank", "Kas Warung"]) {
  // Akhir bulan maupun tengah bulan harus sama dengan saldo akun di mesin laporan untuk data s.d. tanggal itu.
  for (const d of ["2026-01-31", "2026-06-17", "2026-09-30"]) {
    check(`${name} per ${d}`, cashBalanceAt(cb, name, d).balance, computeProvisional(cb, d, "2026-12-16").result.closingBalance[name]);
  }
}
check("Total kas 30 Sep = neraca resmi", ["Kas Tunai", "Kas Bank", "Kas Warung"].reduce((s, x) => s + cashBalanceAt(cb, x, "2026-09-30").balance, 0),
  R.balanceSheet.closing.cashOnHand + R.balanceSheet.closing.cashInBank + R.balanceSheet.closing.pettyCash);

console.log("\n== Skenario: laporan sementara per tanggal (bulan belum ditutup) ==");
const sp: EngineInput = readExcelV2().input;
sp.settings.closedMonth = 0;
sp.ops = { 9: { stockValue: 5000000, purchasesTotal: 1, salesTotal: null } };
const P30 = computeProvisional({ ...sp, ops: {} }, "2026-09-30", "2026-12-16");
check("Per 30 Sep = laba bersih resmi", P30.result.profitLossTotal.netProfit, -54996702);
check("Per 30 Sep = total aset resmi", P30.result.balanceSheet.closing.totalAssets, 101739014);
check("Bulan resmi tetap 0", P30.provisional.officialClosedMonth, 0);
const P15 = computeProvisional(sp, "2026-09-15", "2026-12-16");
const posTo = (d: string) => R.days.filter((x) => x.date >= "2026-09-01" && x.date <= d).reduce((a, x) => a + x.calc.totalPos, 0);
check("Per 15 Sep: omzet POS hanya s.d. tanggal 15", P15.result.months[9].totalPos, posTo("2026-09-15"));
flag("Per 15 Sep: omzet lebih kecil dari sebulan penuh", posTo("2026-09-15") > 0 && posTo("2026-09-15") < posTo("2026-09-30"));
check("Per 15 Sep: laba Agustus tidak berubah", P15.result.profitLoss[8].netProfit, Math.round(R.profitLoss[8].netProfit));
const usesStock = (p: typeof P15) => p.result.autoJournal.some((j) => j.isInventoryAdjustment);
flag("Nilai stok akhir September baru dipakai per 30 Sep", !usesStock(P15) && usesStock(computeProvisional(sp, "2026-09-30", "2026-12-16")));
flag("Per 15 Sep: tidak ada jurnal sesudah tanggal laporan", P15.result.allJournal.every((j) => j.date <= "2026-09-15"));
for (const p of [P15, P30]) for (const c of p.result.checks.filter((c) => c.level !== "warn")) flag(`Cek per ${p.provisional.asOf}: ${c.label}`, c.ok);
const zeroCash = { ...sp, accounts: sp.accounts.map((a) => (a.cashCategory === "KAS" ? { ...a, openingBalance: 0 } : a)) };
const warnsCash = (p: typeof P15) => p.provisional.notes.some((n) => n.startsWith("Saldo awal kas"));
flag("Saldo awal kas Rp 0 diingatkan, saldo terisi tidak", warnsCash(computeProvisional(zeroCash, "2026-09-15", "2026-12-16")) && !warnsCash(P15));
for (const n of P15.provisional.notes) console.log(`INFO  ${n}`);

console.log("\n== Skenario: nota wajib ==");
const acct = (name: string) => readExcelV2().input.accounts.find((a) => a.name === name)!;
const needs = (d: string, c: string) => expectsReceipt(acct(d), acct(c));
for (const [d, c] of [["Biaya Bahan Baku", "Kas Bank"], ["Biaya Bahan Baku", "Utang Usaha Lancar"], ["Peralatan", "Kas Bank"], ["Beban Dibayar di Muka", "Kas Bank"]])
  flag(`${d} / ${c}: perlu nota`, needs(d, c));
for (const [d, c] of [["Beban Gaji", "Kas Bank"], ["Prive", "Kas Bank"], ["Kas Bank", "Kas Tunai"], ["Utang Usaha Lancar", "Kas Bank"], ["Piutang Lainnya", "Kas Tunai"], ["Kas Bank", "Ekuitas Kopi Parang"], ["Biaya Sewa Tempat", "Beban Dibayar di Muka"]])
  flag(`${d} / ${c}: tidak perlu nota`, !needs(d, c));
flag("Nota kosong, '-', dan 'tanpa nota' tanpa alasan dianggap belum ada", ![null, "", " - ", "tanpa nota", "Tanpa nota:"].some(hasReceipt));
flag("Nomor nota atau 'tanpa nota' beserta alasan diterima", ["6/12/26", "NB-01", "tanpa nota, pasar"].every(hasReceipt));

console.log("\n== Skenario: utang & piutang per pihak ==");
const pb = readExcelV2().input;
const sumOf = (rows: ReturnType<typeof partyBalancesAt>, name: string) => rows.filter((r) => r.account === name).reduce((s, r) => s + r.balance, 0);
for (const d of ["2026-01-31", "2026-06-30", "2026-09-30"]) {
  const closing = computeProvisional(pb, d, "2026-12-16").result.closingBalance;
  const rows = partyBalancesAt(pb, [], d);
  for (const a of pb.accounts.filter(partyAccountKind)) check(`${a.name} per ${d}: jumlah per pihak = Buku Besar`, sumOf(rows, a.name), (a.normal === "K" ? -1 : 1) * closing[a.name] || 0);
}
const jr = (date: string, debit: string, credit: string, amount: number, party: string, dueDate: string | null = null) =>
  ({ voucherNo: "X", date, debit, credit, amount, description: "uji", event: "", party, receiptNo: "", dueDate });
const UU = "Utang Usaha Lancar";
const small: EngineInput = { ...pb, daily: [], accounts: pb.accounts.map((a) => ({ ...a, openingBalance: a.name === UU ? 500 : 0 })), journal: [
  jr("2026-02-01", "Biaya Bahan Baku", UU, 1000, "Toko A", "2026-02-15"), jr("2026-03-01", "Biaya Bahan Baku", UU, 700, "Toko A", "2026-03-15"),
  jr("2026-03-05", UU, "Kas Bank", 1200, "Toko A"), jr("2026-03-06", UU, "Kas Bank", 50, "Toko B"),
] };
const open0: OpeningItem[] = [{ account: UU, party: "Toko A", date: null, voucherNo: "", description: "awal", dueDate: null, amount: 300 }];
const pr = partyBalancesAt(small, open0, "2026-12-31");
const tokoA = pr.find((r) => r.party === "Toko A")!;
check("Pelunasan memotong tagihan paling lama: sisa Toko A", tokoA.balance, 800);
check("Sisa tagihan pertama", tokoA.items[0].remaining, 100);
flag("Jatuh tempo terdekat = tagihan yang belum lunas paling lama", tokoA.items[0].dueDate === "2026-02-15" && tokoA.items.length === 2);
check("Lebih bayar tampil negatif", pr.find((r) => r.party === "Toko B")!.balance, -50);
check("Saldo awal yang tidak dirinci masuk tanpa pihak", pr.find((r) => r.party === "")!.balance, 200);
const nextYear: EngineInput = { ...small, journal: [], accounts: small.accounts.map((a) => (a.name === UU ? { ...a, openingBalance: 950 } : a)) };
const carried = partyBalancesAt(nextYear, carryForwardParties(pr), "2027-01-31");
flag("Tahun berikutnya: sisa dan jatuh tempo per pihak terbawa", JSON.stringify(carried.map((r) => [r.party, r.balance])) === JSON.stringify(pr.map((r) => [r.party, r.balance]))
  && carried.find((r) => r.party === "Toko A")!.items[0].dueDate === "2026-02-15");

console.log("\n== Skenario: baris arus kas mengikuti isi utang & sewa di muka ==");
const DM = "Beban Dibayar di Muka";
const cfPrepaid = (journal: ReturnType<typeof jr>[], closedMonth = 12) =>
  compute({ ...pb, settings: { ...pb.settings, closedMonth }, daily: [], assets: [], taxFilings: {}, ops: {}, accounts: small.accounts, journal });
const lineOf = (r: ReturnType<typeof cfPrepaid>, l: string, m: number) => r.cashFlowLines[l][m];
const C1 = cfPrepaid([
  jr("2026-02-01", "Biaya Bahan Baku", UU, 1000, "Toko A"), jr("2026-02-02", "Peralatan", UU, 600, "Toko A"),
  jr("2026-03-01", UU, "Kas Bank", 1000, "Toko A"), jr("2026-04-01", UU, "Kas Bank", 600, "Toko A"),
  jr("2026-05-01", UU, "Kas Bank", 300, "Toko B"),
]);
check("Bayar utang bahan (paling lama) → bahan baku", lineOf(C1, "OP3", 3), -1000);
check("Bayar utang alat → pembelian peralatan", lineOf(C1, "IN1", 4), -600);
check("Bayar utang tanpa tagihan → beban lainnya", lineOf(C1, "OP6", 5), -300);
const C2 = cfPrepaid([
  jr("2026-01-02", DM, "Kas Bank", 1000, ""), jr("2026-01-31", "Biaya Sewa Tempat", DM, 200, ""),
  jr("2026-02-01", DM, UU, 900, "Pemilik ruko"), jr("2026-02-28", "Biaya Sewa Tempat", DM, 200, ""),
  jr("2026-03-01", UU, "Kas Bank", 900, "Pemilik ruko"),
]);
check("Sewa di muka → sewa", lineOf(C2, "OP5", 1), -1000);
check("Sewa di muka yang diutang, saat dibayar → sewa", lineOf(C2, "OP5", 3), -900);
const C3 = cfPrepaid([jr("2026-01-02", DM, "Kas Bank", 1000, ""), jr("2026-01-31", "Biaya Sewa Tempat", DM, 100, ""), jr("2026-01-31", "Biaya Tagihan Bulanan", DM, 200, "")]);
check("Isi campuran dibagi, jumlah tetap persis", lineOf(C3, "OP5", 1) + lineOf(C3, "OP6", 1), -1000);
check("Isi campuran: bagian sewa", lineOf(C3, "OP5", 1), -333);
check("Belum ada amortisasi → baris akunnya", lineOf(cfPrepaid([jr("2026-01-02", DM, "Kas Bank", 1000, "")]), "OP6", 1), -1000);
const C4 = cfPrepaid([{ ...jr("2026-01-02", DM, "Kas Bank", 1000, ""), legacyCashFlow: true }, jr("2026-01-31", "Biaya Sewa Tempat", DM, 200, "")]);
check("Sewa di muka yang dicatat sebelum rilis: baris lama tidak bergeser", lineOf(C4, "OP6", 1), -1000);
for (const r of [C1, C2, C3, C4]) check("Kas akhir arus kas = saldo kas", r.cashFlow[12].closing, r.cashLedgerTotal);

console.log("\n== Skenario: utang & piutang dibagi 12 bulan di Neraca ==");
const JP = "Utang Usaha Jangka Panjang", PL = "Piutang Lainnya", UL = "Utang Lainnya";
const mat = (inst: Record<string, number>) => {
  const input: EngineInput = {
    ...pb, settings: { ...pb.settings, closedMonth: 3 }, daily: [], assets: [], taxFilings: {}, ops: {}, accounts: small.accounts.map((a) => ({ ...a, openingBalance: 0 })),
    journal: [
      jr("2026-01-05", "Kas Bank", JP, 60000, "Bank"), jr("2026-02-05", JP, "Kas Bank", 3000, "Bank"),
      jr("2026-01-06", "Kas Bank", JP, 5000, "Tanpa jadwal"), jr("2026-01-07", "Kas Bank", JP, 8000, "Jatuh tempo", "2027-03-31"),
      jr("2026-01-08", "Kas Bank", UL, 4000, "Teman", "2027-04-01"), jr("2026-01-09", "Biaya Bahan Baku", UU, 700, "Toko A", "2026-04-09"),
      jr("2026-01-10", PL, "Kas Bank", 2400, "Karyawan"),
    ],
  };
  const R = compute(input);
  const m = splitMaturity(partyBalancesAt(input, [], "2026-03-31"), "2026-03-31", inst);
  return { raw: R.balanceSheet.closing, b: applyMaturity(R.balanceSheet.closing, m), m };
};
const M1 = mat({ Bank: 3000, Karyawan: 100 });
check("Bank sisa 57.000, cicilan 3.000: 36.000 + tempo 31 Mar 2027 8.000 → pendek", M1.b.longTermDue, 44000);
check("Jangka panjang: bank 21.000 + tanpa jadwal 5.000 + tempo > 12 bulan 4.000", M1.b.longTermPayables, 30000);
check("Utang supplier tetap jangka pendek", M1.b.accountsPayable, 700);
check("Piutang karyawan > 12 bulan", M1.b.longTermReceivables, 1200);
flag("Pinjaman tanpa jadwal diingatkan", M1.m.unknown.length === 1 && M1.m.unknown[0].party === "Tanpa jadwal");
flag("Total aset, liabilitas, dan ekuitas tidak berubah", (["totalAssets", "totalLiabilities", "totalEquity", "balanceCheck"] as const).every((k) => M1.b[k] === M1.raw[k])
  && M1.b.currentAssets + M1.b.nonCurrentAssets === M1.raw.totalAssets && M1.b.currentLiabilities + M1.b.longTermPayables === M1.raw.totalLiabilities);
check("Cicilan lebih besar dari sisa: semuanya jangka pendek", mat({ Bank: 10000 }).b.longTermDue, 65000);

console.log("\n== Skenario: pelunasan Utang Usaha di arus kas ==");
// Data Excel: Utang Usaha berisi gaji supervisor (dicicil Jan–Jun, dibayar Juli) dan titipan gaji yang masuk lewat kas.
check("Juli: pelunasan gaji masuk baris gaji", R.cashFlowLines.OP4[7], sumJournalCash(7, "Beban Gaji") - 6000000);
check("Total operasi Juli tidak berubah", R.cashFlow[7].closing - R.cashFlow[7].opening, R.cashFlow[7].netChange);
function sumJournalCash(m: number, name: string) {
  const kas = new Set(R.accounts.filter((a) => a.cashCategory === "KAS").map((a) => a.name));
  return R.allJournal.filter((j) => j.month === m).reduce((s, j) => s + (j.debit === name && kas.has(j.credit) ? -j.amount : j.credit === name && kas.has(j.debit) ? j.amount : 0), 0);
}
const cf = (journal: EngineInput["journal"], extra: Partial<EngineInput> = {}) =>
  compute({ ...small, settings: { ...small.settings, closedMonth: 12 }, assets: [], taxFilings: {}, ops: {}, journal, ...extra });
const BB = "Biaya Bahan Baku";
const c1 = cf([jr("2026-02-01", BB, UU, 1000, "Toko A"), jr("2026-02-01", "Beban Gaji", UU, 400, "Budi"), jr("2026-02-02", "Peralatan", UU, 300, "Toko A"),
  jr("2026-03-01", UU, "Kas Bank", 1200, "Toko A"), jr("2026-03-01", UU, "Kas Bank", 400, "Budi"), jr("2026-03-02", UU, "Kas Bank", 50, "Toko C"),
  jr("2026-03-03", UU, BB, 60, "Toko A")]);
check("Utang bahan lunas → bahan baku", c1.cashFlowLines.OP3[3], -1000);
check("Utang alat lunas → investasi", c1.cashFlowLines.IN1[3], -200);
check("Utang gaji lunas → gaji", c1.cashFlowLines.OP4[3], -400);
check("Tanpa tagihan → beban lainnya", c1.cashFlowLines.OP6[3], -50);
check("Retur mengurangi sisa tagihan", c1.openPayables.reduce((s, o) => s + o.amount, 0), 40);
const c2 = cf([jr("2027-01-05", UU, "Kas Bank", 700, "Toko A")], { openPayables: [{ party: "Toko A", source: BB, amount: 700 }], settings: { ...small.settings, year: 2027, closedMonth: 12 } });
check("Utang bahan tahun lalu dibayar Januari → bahan baku", c2.cashFlowLines.OP3[1], -700);

console.log("\n== Skenario: sewa otomatis ==");
const rentOn = (through: string) => ({ ...small.settings, closedMonth: 12, rent: { annual: 120_000_000, startMonth: 10, dueDay: 31, party: "Pemilik Tempat", through } });
const payRent = [jr("2026-11-20", UU, "Kas Bank", 10_000_000, "Pemilik Tempat")];
const c3 = cf(payRent, { settings: rentOn("2026-11-15") });
check("Tagihan sewa s.d. hari ini saja (Okt, Nov)", c3.autoJournal.filter((j) => j.sourceType === "rent").length, 2);
check("Biaya sewa = harga tahunan / 12, dua bulan", c3.closingBalance["Biaya Sewa Tempat"], 20_000_000);
check("Pembayaran sewa masuk baris sewa (OP5)", c3.cashFlowLines.OP5[11], -10_000_000);
const rentParties = partyBalancesAt({ ...small, settings: rentOn("2026-11-15"), journal: payRent }, [], "2026-12-31");
const landlord = rentParties.find((r) => r.party === "Pemilik Tempat")!;
check("Tunggakan sewa per pihak (Nov belum dibayar)", landlord.balance, 10_000_000);
flag("Jatuh tempo dipotong ke akhir bulan (30 Nov)", landlord.items[0].dueDate === "2026-11-30");
const c4 = cf([jr("2026-10-10", UU, "Kas Bank", 10_000_000, "Pemilik Tempat")], { settings: rentOn("2026-10-15") });
check("Bayar sewa bulan pertama di tengah bulan → baris sewa", c4.cashFlowLines.OP5[10], -10_000_000);
check("Tanpa pengaturan sewa: tidak ada tagihan", cf([]).autoJournal.filter((j) => j.sourceType === "rent").length, 0);

// ---------- Logika 20: gaji harian per periode ----------
console.log("\nGaji harian");
const rules = { lateMode: "PER_EVENT" as const, lateAmount: 10_000, sickPaid: true, halfDayMeal: true };
const rate = { dailyRate: 100_000, mealPerDay: 15_000, overtimePerHour: 12_500 };
const att: Attendance = { fullDays: 24, halfDays: 1, sickDays: 1, leaveDays: 2, lateCount: 3, lateMinutes: 45, overtimeHours: 4.5, bonus: 200_000, bonCut: 300_000 };
const pay = computePay(rules, rate, att);
check("Gaji pokok 24 + ½ + 1 sakit = 25,5 hari", pay.base, 2_550_000);
check("Uang makan 25 hari (sakit tidak dapat)", pay.meal, 375_000);
check("Lembur 4,5 jam", pay.overtime, 56_250);
check("Beban gaji setelah potongan telat 3 kali", pay.gross, 3_151_250);
check("Diterima setelah potong bon", pay.net, 2_851_250);
check("Potongan telat per menit", computePay({ ...rules, lateMode: "PER_MINUTE", lateAmount: 1_000 }, rate, att).lateCut, 45_000);
check("Sakit tidak dibayar bila aturannya begitu", computePay({ ...rules, sickPaid: false }, rate, att).base, 2_450_000);
check("Setengah hari tanpa uang makan", computePay({ ...rules, halfDayMeal: false }, rate, att).meal, 360_000);
check("Potongan telat tidak membuat gaji minus", computePay(rules, rate, { ...att, fullDays: 0, halfDays: 0, sickDays: 0, overtimeHours: 0, bonus: 0, bonCut: 0 }).net, 0);
const period = (y: number, m: number, prev: string | null) => { const d = payrollPeriod(y, m, prev); return `${d.from} ${d.to} ${d.payDate}`; };
flag("Januari 2027 mulai tanggal 1", period(2027, 1, null) === "2027-01-01 2027-01-28 2027-01-29");
flag("Februari 2027 mulai 29 Januari, dibayar 28 Februari", period(2027, 2, "2027-01-28") === "2027-01-29 2027-02-28 2027-02-28");
flag("Maret 2027 mulai 1 Maret", period(2027, 3, "2027-02-28") === "2027-03-01 2027-03-28 2027-03-29");
flag("Februari 2028 (kabisat) dibayar tanggal 29", period(2028, 2, "2028-01-28") === "2028-01-29 2028-02-28 2028-02-29");
flag("Januari 2028 melewati pergantian tahun", period(2028, 1, "2027-12-28") === "2027-12-29 2028-01-28 2028-01-29");
console.log(fail ? `\n${fail} angka tidak cocok.` : "\nSemua angka cocok dengan Excel v2, dan skenario Parang-ops & tahun baru lolos.");
process.exit(fail ? 1 : 0);
