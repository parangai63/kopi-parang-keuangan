// Membangun cadangan satu tahun buku dalam format KOPI_PARANG_LAPORAN_KEUANGAN_2026_v2.xlsx (sheet, gaya, rumus,
// grafik sama persis). Murni: tidak menyentuh database, supaya bisa diuji dari data file v2 (scripts/check-backup-excel.ts).
//
// Yang ditulis hanya kolom INPUT; semua sheet laporan tetap rumus template dan dihitung Excel saat file dibuka:
//   PENGATURAN, AKUN (+ rincian saldo awal), OMZET HARIAN, JURNAL (UMUM + blok rumus OTOMATIS/PENYESUAIAN per bulan),
//   ASET TETAP, PAJAK, ANALISIS EVENT (nama + keterangan).
// Data aplikasi yang tidak punya tempat di v2 masuk ke sheet LAMPIRAN di akhir file.
// Bila data melebihi baris template (jurnal, aset, event, tahun kabisat), baris disisipkan dengan cara yang sama
// seperti Insert Rows di Excel, jadi semua rumus, nama range, dan grafik ikut menyesuaikan.
import { BULAN, compute, lastDayOfMonth } from "../../engine/engine";
import type { EngineInput } from "../../engine/types";
import { CellValue, Row, Sheet, Workbook, colNum, translateFormula } from "./xlsx";

export interface BackupYearMeta {
  businessName: string;
  revenueTarget: number;
  receiptRequiredFrom: number;
  preparedBy: string;
  approvedBy: string;
  limits: { foodCost: number; payroll: number; occupancy: number; primeCost: number; netMargin: number };
  /** per kode akun */
  accountMeta: Record<string, { reportLine: string | null; description: string | null; isActive?: boolean }>;
  /** rincian saldo awal per pihak (hanya tahun buku pertama) */
  openingDetails: { account: string; party: string; amount: number }[];
  events: { name: string; startDate: string | null; notes: string | null; log: { date: string; note: string }[] }[];
  parties: { name: string; type: string; isActive: boolean; monthlyInstallment: number | null }[];
  /** semua jurnal UMUM tahun ini, termasuk yang dibatalkan */
  journalLog: {
    voucherNo: string; date: string; receiptNo: string; dueDate: string | null; voidedAt: string | null;
    debit: string; credit: string; amount: number; description: string; event: string; party: string;
  }[];
  voidedAssets: { name: string; acquiredOn: string; cost: number; usefulLifeYears: number; voidedAt: string }[];
  taxFilings: { month: number; reportedRevenue: number | null; pbjtPaid: number | null; sspdNo: string | null; filedOn: string | null }[];
  ops: { month: number; stockValue: number | null; purchasesTotal: number | null; salesTotal: number | null; note: string | null }[];
  closings: { month: number; closedAt: string; reopenedAt: string | null }[];
  reconciliations: { date: string; account: string; bookBalance: number; actualBalance: number; note: string | null }[];
  reportNotes: { sortOrder: number; title: string; body: string }[];
  /** keterangan waktu pembuatan cadangan (WIB), mis. "2 Des 2026 14.30" */
  generatedAt: string;
}

export class BackupCapacityError extends Error {}

// Tata letak template v2 (diperiksa saat membangun; bila template berubah, pembangunan gagal dengan pesan jelas).
const T = {
  omzet: { sheet: "OMZET HARIAN", first: 5, last: 369, inputs: ["C", "D", "F", "G", "H", "L", "M", "N", "R", "S"] },
  jurnal: { sheet: "JURNAL", first: 5, last: 3004, umumProto: 5, minSpare: 500 },
  aset: { sheet: "ASET TETAP", first: 6, lastSlot: 23, placeholder: 24 },
  event: { sheet: "ANALISIS EVENT", first: 5, last: 10 },
  pajak: { sheet: "PAJAK", first: 6 },
  akun: { sheet: "AKUN", first: 6, last: 45, equityRow: 21, detailLabel: 49, detailFirst: 50, note: 57 },
};

/** Nomor seri tanggal Excel (1900) dari 'YYYY-MM-DD'. */
export const excelSerial = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86400000 + 25569;
};

function daysOfYear(y: number): string[] {
  const out: string[] = [];
  for (let t = Date.UTC(y, 0, 1); t < Date.UTC(y + 1, 0, 1); t += 86400000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

const num = (n: number | null | undefined): CellValue => (n == null ? null : n);
const ya = (b: boolean) => (b ? "YA" : "TIDAK");

/** Baris baru dari baris contoh: gaya disalin, rumus digeser ke baris tujuan, nilai dikosongkan. */
function fromProto(proto: Row, host: string, dRow: number, keepValues = false): Row {
  const cells = new Map(
    [...proto.cells].map(([k, c]) => [
      k,
      c.f !== undefined ? { s: c.s, f: translateFormula(c.f, host, dRow) } : keepValues ? { ...c } : { s: c.s },
    ]),
  );
  return { attrs: proto.attrs, cells };
}

/** Saldo awal 3101 = aset (saldo normal D − K) − liabilitas, tanpa merujuk baris `self`. */
export function equityOpeningFormula(self: number, first: number, last: number): string {
  const ranges = [
    [first, self - 1],
    [self + 1, last],
  ].filter(([a, b]) => a <= b);
  const sum = (...crit: string[]) =>
    ranges
      .map(([a, b]) => `SUMIFS($H$${a}:$H$${b},${crit.map((c, i) => `${["$C", "$E"][i]}$${a}:${["$C", "$E"][i]}$${b},"${c}"`).join(",")})`)
      .join("+");
  return `(${sum("ASET", "D")})-(${sum("ASET", "K")})-(${sum("LIABILITAS")})`;
}

const PL = "LABA RUGI";
/** Nama akun sebagai kriteria SUMIF: kutip digandakan, wildcard (~ * ?) di-escape. */
const sumifName = (name: string) => `"${name.replace(/[~*?]/g, "~$&").replace(/"/g, '""')}"`;

/**
 * Sheet LABA RUGI template menyebut akun satu per satu, jadi akun tambahan harus ditulis di sana:
 * 41xx & 61xx = baris sendiri sebelum baris total, 71xx & 72xx = ikut dijumlah di baris lain-lain.
 */
async function addProfitLossAccounts(wb: Workbook, accounts: EngineInput["accounts"]) {
  const custom = (prefix: string, builtinMax: string) =>
    accounts.filter((a) => a.code.startsWith(prefix) && a.code > builtinMax).map((a) => a.name);
  const sh = wb.sheet(PL);

  const addTerms = (row: number, base: string, names: string[]) => {
    expect(!!sh.cell(`C${row}`)?.f?.includes(`"${base}"`), `LABA RUGI baris ${row} (${base})`);
    if (!names.length) return;
    for (const c of sh.rows.get(row)!.cells.values()) {
      c.f = c.f?.replace(/(-?)SUMIF\([^()]*\)/, (term, sign) =>
        term + names.map((n) => (sign ? "" : "+") + term.replace(`"${base}"`, () => sumifName(n))).join(""));
    }
  };
  const addRows = async (proto: number, base: string, names: string[]) => {
    expect(!!sh.cell(`C${proto}`)?.f?.includes(`"${base}"`), `LABA RUGI baris ${proto} (${base})`);
    expect(!!sh.cell(`C${proto + 1}`)?.f?.includes(`N(C${proto})`), `LABA RUGI baris total ${proto + 1}`);
    if (!names.length) return;
    await wb.insertRows(PL, proto + 1, names.length);
    names.forEach((name, i) => {
      // Hanya rujukan ke baris contoh yang digeser; pembagi % (pendapatan bersih) tetap di barisnya.
      const row = sh.rowCopy(proto);
      for (const c of row.cells.values()) {
        c.f = c.f
          ?.replace(new RegExp(`\\b([A-Z]+)${proto}\\b`, "g"), (_, col) => `${col}${proto + 1 + i}`)
          .replace(`"${base}"`, () => sumifName(name));
      }
      sh.rows.set(proto + 1 + i, row);
      sh.set(`B${proto + 1 + i}`, name);
    });
    for (const c of sh.rows.get(proto + 1 + names.length)!.cells.values()) {
      c.f = c.f?.replace(new RegExp(`\\+N\\(([A-Z]+)${proto}\\)`), (term, col) =>
        term + names.map((_, i) => `+N(${col}${proto + 1 + i})`).join(""));
    }
  };
  // Dari bawah ke atas supaya nomor baris template tetap berlaku.
  addTerms(40, "Biaya Lainnya", custom("72", "7201"));
  addTerms(39, "Pendapatan Lainnya", custom("71", "7101"));
  await addRows(32, "Beban Penyusutan Peralatan", custom("61", "6111"));
  await addRows(8, "Pendapatan non Cafe", custom("41", "4102"));
}

function clearRows(sh: Sheet, from: number, to: number) {
  for (const r of [...sh.rows.keys()]) if (r >= from && r <= to) sh.rows.delete(r);
}

function expect(ok: boolean, what: string) {
  if (!ok) throw new Error(`Template Excel v2 tidak sesuai: ${what}`);
}

export async function buildYearWorkbook(template: Buffer | Uint8Array, input: EngineInput, meta: BackupYearMeta): Promise<Buffer> {
  const wb = await Workbook.load(template);
  const S = input.settings;
  const Y = S.year;
  const R = compute(input);

  // ---------- cek tata letak template ----------
  expect(wb.text(T.jurnal.sheet, "A4") === "No. Bukti", "JURNAL!A4");
  expect(wb.text(T.omzet.sheet, "A4") === "Tanggal", "OMZET HARIAN!A4");
  expect(wb.text(T.aset.sheet, "B25") === "TOTAL", "ASET TETAP!B25");
  expect(wb.text(T.event.sheet, "B11").startsWith("TOTAL"), "ANALISIS EVENT!B11");
  expect(wb.text(T.akun.sheet, `B${T.akun.detailLabel}`).toLowerCase().startsWith("rincian saldo awal"), "AKUN rincian saldo awal");
  expect(wb.text(T.akun.sheet, `A${T.akun.equityRow}`) === "3101", "AKUN baris 3101");
  expect((wb.definedName("J_NOM") ?? "").endsWith(`$${T.jurnal.last}`), "nama range J_NOM");

  // ---------- susun data ----------
  const accounts = [...input.accounts].sort((a, b) => a.code.localeCompare(b.code));
  const akunSlots = T.akun.last - T.akun.first + 1;
  if (accounts.length > akunSlots) {
    throw new BackupCapacityError(
      `Format Excel v2 memuat ${akunSlots} akun, sedangkan daftar akun berisi ${accounts.length}. Pakai cadangan JSON.`,
    );
  }

  const days = daysOfYear(Y);
  const dayByDate = new Map(input.daily.map((d) => [d.date, d]));

  // Jurnal per bulan: UMUM (urut tanggal), lalu blok jurnal otomatis bulan itu, lalu penyesuaian persediaan.
  const umumByMonth: EngineInput["journal"][] = Array.from({ length: 13 }, () => []);
  for (const j of input.journal) umumByMonth[Number(j.date.slice(5, 7))].push(j);
  const invByMonth = new Map<number, (typeof R.autoJournal)[number][]>();
  // Juga tagihan sewa otomatis: keduanya tidak punya rumus di Excel v2, jadi ditulis sebagai angka.
  for (const j of R.autoJournal.filter((x) => x.isInventoryAdjustment || x.sourceType === "rent")) {
    invByMonth.set(j.month, [...(invByMonth.get(j.month) ?? []), j]);
  }

  // Event: yang dipakai jurnal tahun ini (urut tanggal pertama), lalu event lain yang mulai di tahun ini.
  const eventFirst = new Map<string, string>();
  for (const j of [...input.journal].sort((a, b) => a.date.localeCompare(b.date))) {
    if (j.event && !eventFirst.has(j.event)) eventFirst.set(j.event, j.date);
  }
  for (const e of meta.events) {
    if (!eventFirst.has(e.name) && e.startDate?.startsWith(`${Y}-`)) eventFirst.set(e.name, e.startDate);
  }
  const eventNames = [...eventFirst.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([n]) => n);
  const eventNotes = new Map(meta.events.map((e) => [e.name, e.notes ?? ""]));

  // ---------- kapasitas: sisipkan baris dulu, sebelum baris contoh diambil ----------
  const jurnalSheet = wb.sheet(T.jurnal.sheet);
  const autoStart = [...jurnalSheet.rows.keys()]
    .sort((a, b) => a - b)
    .find((r) => wb.text(T.jurnal.sheet, `I${r}`) === "OTOMATIS")!;
  expect(autoStart !== undefined, "blok jurnal OTOMATIS");
  const autoBlock: number[] = [];
  for (let r = autoStart; ["OTOMATIS", "PENYESUAIAN"].includes(wb.text(T.jurnal.sheet, `I${r}`)); r++) autoBlock.push(r);
  const pbjtRow = autoBlock.find((r) => wb.text(T.jurnal.sheet, `I${r}`) === "PENYESUAIAN")!;
  expect(autoBlock.length === 8 && pbjtRow !== undefined, "blok jurnal otomatis 8 baris");

  const jurnalRows =
    input.journal.length + 12 * autoBlock.length + [...invByMonth.values()].reduce((s, l) => s + l.length, 0);
  const jurnalCap0 = T.jurnal.last - T.jurnal.first + 1;
  const jurnalCap = jurnalRows <= jurnalCap0 ? jurnalCap0 : jurnalRows + T.jurnal.minSpare;

  const omzetExtra = days.length - (T.omzet.last - T.omzet.first + 1);
  const asetSlots0 = T.aset.lastSlot - T.aset.first + 1;
  const asetExtra = Math.max(0, input.assets.length - asetSlots0);
  const eventSlots0 = T.event.last - T.event.first + 1;
  const eventExtra = Math.max(0, eventNames.length - eventSlots0);

  // "Sebelum baris terakhir" supaya range yang berakhir di baris itu ikut membesar.
  await wb.insertRows(T.omzet.sheet, T.omzet.last, omzetExtra);
  await wb.insertRows(T.jurnal.sheet, T.jurnal.last, jurnalCap - jurnalCap0);
  await wb.insertRows(T.aset.sheet, T.aset.placeholder, asetExtra);
  await wb.insertRows(T.event.sheet, T.event.last, eventExtra);
  await addProfitLossAccounts(wb, accounts);

  // ---------- PENGATURAN ----------
  const P = wb.sheet("PENGATURAN");
  P.set("C4", meta.businessName);
  P.set("C5", Y);
  P.set("C6", S.closedMonth);
  P.set("C8", S.pbjtRate);
  P.set("C9", ya(S.priceIncludesTax));
  P.set("C10", ya(S.accruePbjt));
  P.set("C12", meta.revenueTarget);
  P.set("C14", meta.limits.foodCost);
  P.set("C15", meta.limits.payroll);
  P.set("C16", meta.limits.occupancy);
  P.set("C17", meta.limits.primeCost);
  P.set("C18", meta.limits.netMargin);

  // ---------- AKUN ----------
  const A = wb.sheet(T.akun.sheet);
  expect(!!A.cell(`H${T.akun.equityRow}`)?.f, "rumus saldo awal 3101 di AKUN");
  const akunProto = new Map<number, Row>();
  for (let r = T.akun.first; r <= T.akun.last; r++) akunProto.set(r, A.rowCopy(r));
  const labelRow = A.rowCopy(T.akun.detailLabel);
  const detailProto = A.rowCopy(T.akun.detailFirst);
  const noteRow = A.rowCopy(T.akun.note);
  let equityAt = T.akun.equityRow;
  for (let i = 0; i < akunSlots; i++) {
    const r = T.akun.first + i;
    A.rows.set(r, fromProto(akunProto.get(r)!, T.akun.sheet, 0));
    const a = accounts[i];
    if (!a) continue;
    const m = meta.accountMeta[a.code] ?? { reportLine: null, description: null };
    A.set(`A${r}`, a.code);
    A.set(`B${r}`, a.name);
    A.set(`C${r}`, a.group);
    A.set(`D${r}`, m.reportLine);
    A.set(`E${r}`, a.normal);
    A.set(`F${r}`, a.cashCategory);
    A.set(`G${r}`, a.cashFlowLine);
    // 3101 Ekuitas: rumus penyeimbang (aset − liabilitas), sama seperti mesin hitung. Rumus template menjumlah
    // $H$6:$H$45 yang mencakup selnya sendiri (circular reference di Excel/Google Sheets saat dihitung ulang),
    // jadi range-nya dipecah melompati baris ini.
    if (a.code === "3101") {
      A.set(`H${r}`, { f: equityOpeningFormula(r, T.akun.first, T.akun.last) });
      equityAt = r;
    } else A.set(`H${r}`, a.openingBalance);
    A.set(`I${r}`, m.description);
  }
  if (equityAt !== T.akun.equityRow) await wb.mapComments(T.akun.sheet, (r) => (r === T.akun.equityRow ? equityAt : r));
  clearRows(A, T.akun.detailLabel, Number.MAX_SAFE_INTEGER);
  A.rows.set(T.akun.detailLabel, labelRow);
  meta.openingDetails.forEach((d, i) => {
    const r = T.akun.detailFirst + i;
    A.rows.set(r, fromProto(detailProto, T.akun.sheet, 0));
    A.set(`B${r}`, d.account);
    A.set(`D${r}`, d.party);
    A.set(`H${r}`, d.amount);
  });
  A.rows.set(Math.max(T.akun.note, T.akun.detailFirst + meta.openingDetails.length + 1), noteRow);

  // ---------- OMZET HARIAN ----------
  const O = wb.sheet(T.omzet.sheet);
  const omzetProto = O.rowCopy(T.omzet.first);
  // Batas "Cek selisih tunai" tertulis 50000 di rumus Status; ikut pengaturan aplikasi.
  const uCol = colNum("U");
  const uCell = omzetProto.cells.get(uCol);
  expect(!!uCell?.f && /ABS\(O\d+\)>50000/.test(uCell.f), "rumus Status OMZET HARIAN");
  uCell!.f = uCell!.f!.replace(/(ABS\(O\d+\)>)50000/, `$1${Math.round(S.cashDiffThreshold)}`);
  clearRows(O, T.omzet.first, Number.MAX_SAFE_INTEGER);
  days.forEach((iso, i) => {
    const r = T.omzet.first + i;
    O.rows.set(r, fromProto(omzetProto, T.omzet.sheet, i));
    O.set(`A${r}`, excelSerial(iso));
    const d = dayByDate.get(iso);
    if (!d) return;
    const bon = d.bons.reduce((s, b) => s + b.amount, 0);
    O.set(`C${r}`, num(d.cashPos));
    O.set(`D${r}`, num(d.edcPos));
    O.set(`F${r}`, num(d.cashShift1));
    O.set(`G${r}`, num(d.cashShift2));
    O.set(`H${r}`, num(d.edcSettled));
    O.set(`L${r}`, d.bons.length ? bon : null);
    O.set(`M${r}`, num(d.compliment));
    O.set(`N${r}`, num(d.ownerBill));
    O.set(`R${r}`, num(d.itemsSold));
    O.set(`S${r}`, num(d.transactions));
  });

  // ---------- JURNAL ----------
  const J = jurnalSheet;
  const umumProto = J.rowCopy(T.jurnal.umumProto);
  const autoProtos = autoBlock.map((r) => ({ row: r, proto: J.rowCopy(r) }));
  const autoText = new Map(autoBlock.map((r) => [r, { C: wb.text(T.jurnal.sheet, `C${r}`), D: wb.text(T.jurnal.sheet, `D${r}`), F: wb.text(T.jurnal.sheet, `F${r}`), H: wb.text(T.jurnal.sheet, `H${r}`), I: wb.text(T.jurnal.sheet, `I${r}`) }]));
  const pbjtProto = J.rowCopy(pbjtRow);
  const lastJ = T.jurnal.first + jurnalCap - 1;
  const blankProto = J.rowCopy(lastJ);
  const monthOfTemplate = BULAN[0]; // teks blok contoh adalah bulan Januari
  clearRows(J, T.jurnal.first, Number.MAX_SAFE_INTEGER);
  let r = T.jurnal.first;
  for (let m = 1; m <= 12; m++) {
    for (const j of umumByMonth[m]) {
      J.rows.set(r, fromProto(umumProto, T.jurnal.sheet, r - T.jurnal.umumProto));
      J.set(`A${r}`, j.voucherNo);
      J.set(`B${r}`, excelSerial(j.date));
      J.set(`C${r}`, j.debit);
      J.set(`D${r}`, j.credit);
      J.set(`E${r}`, j.amount);
      J.set(`F${r}`, j.description);
      J.set(`G${r}`, j.event || null);
      J.set(`H${r}`, j.party || null);
      J.set(`I${r}`, "UMUM");
      r++;
    }
    const end = excelSerial(lastDayOfMonth(Y, m));
    const ym = `${Y}-${String(m).padStart(2, "0")}`;
    autoProtos.forEach(({ row, proto }, i) => {
      const t = autoText.get(row)!;
      J.rows.set(r, fromProto(proto, T.jurnal.sheet, r - row));
      J.set(`A${r}`, `AUTO-${ym}-${String(i + 1).padStart(2, "0")}`);
      J.set(`B${r}`, end);
      J.set(`C${r}`, t.C);
      J.set(`D${r}`, t.D);
      J.set(`F${r}`, t.F.replace(monthOfTemplate, BULAN[m - 1]));
      // Bon karyawan di Excel satu baris per bulan; rincian per karyawan ada di LAMPIRAN BON.
      J.set(`H${r}`, t.H === "Bill Owner" ? t.H : null);
      J.set(`I${r}`, t.I);
      r++;
    });
    for (const inv of invByMonth.get(m) ?? []) {
      // Penyesuaian persediaan dari angka Parang-ops: tidak ada rumusnya di Excel v2, jadi ditulis sebagai angka.
      J.rows.set(r, fromProto(pbjtProto, T.jurnal.sheet, r - pbjtRow));
      J.set(`A${r}`, inv.voucherNo);
      J.set(`B${r}`, excelSerial(inv.date));
      J.set(`C${r}`, inv.debit);
      J.set(`D${r}`, inv.credit);
      J.set(`E${r}`, inv.amount);
      J.set(`F${r}`, inv.description);
      J.set(`H${r}`, inv.party || null);
      J.set(`I${r}`, inv.kind);
      r++;
    }
  }
  for (; r <= lastJ; r++) J.rows.set(r, fromProto(blankProto, T.jurnal.sheet, r - lastJ));

  // ---------- ASET TETAP ----------
  const AT = wb.sheet(T.aset.sheet);
  const asetSlots = asetSlots0 + asetExtra;
  const asetProto = (row: number) => AT.rowCopy(Math.min(row, T.aset.lastSlot));
  const protos = Array.from({ length: asetSlots }, (_, i) => asetProto(T.aset.first + i));
  input.assets.forEach((a, i) => {
    const sched = R.assets[i];
    expect(sched?.name === a.name, `jadwal aset ${a.name}`);
  });
  for (let i = 0; i < asetSlots; i++) {
    const row = T.aset.first + i;
    const src = Math.min(row, T.aset.lastSlot);
    AT.rows.set(row, fromProto(protos[i], T.aset.sheet, row - src));
    const a = input.assets[i];
    if (!a) continue;
    AT.set(`A${row}`, i + 1);
    AT.set(`B${row}`, a.name);
    AT.set(`C${row}`, excelSerial(a.acquiredOn));
    AT.set(`D${row}`, a.cost);
    AT.set(`E${row}`, a.usefulLifeYears);
    AT.set(`T${row}`, R.assets[i].priorAccumulated);
  }

  // ---------- PAJAK ----------
  const X = wb.sheet(T.pajak.sheet);
  for (let m = 1; m <= 12; m++) {
    const f = input.taxFilings[m];
    X.set(`D${T.pajak.first + m - 1}`, num(f?.reportedRevenue));
    X.set(`H${T.pajak.first + m - 1}`, num(f?.pbjtPaid));
  }

  // ---------- ANALISIS EVENT ----------
  const E = wb.sheet(T.event.sheet);
  const eventProto = E.rowCopy(T.event.first);
  const eventSlots = eventSlots0 + eventExtra;
  for (let i = 0; i < eventSlots; i++) {
    const row = T.event.first + i;
    const name = eventNames[i];
    // Baris kosong tanpa rumus: MINIFS/SUMIFS dengan nama kosong akan menjumlah jurnal tanpa tag.
    E.rows.set(row, name ? fromProto(eventProto, T.event.sheet, i) : { attrs: eventProto.attrs, cells: new Map([...eventProto.cells].map(([k, c]) => [k, { s: c.s }])) });
    if (!name) continue;
    E.set(`B${row}`, name);
    E.set(`H${row}`, eventNotes.get(name) || null);
  }

  // ---------- LAMPIRAN ----------
  addAppendices(wb, input, meta);

  return wb.toBuffer();
}

// ---------- sheet LAMPIRAN (data aplikasi yang tidak ada tempatnya di format v2) ----------

type Kind = "t" | "d" | "n";

function addAppendices(wb: Workbook, input: EngineInput, meta: BackupYearMeta) {
  const J = wb.sheet("JURNAL");
  const st = {
    title: J.cell("A1")?.s,
    note: J.cell("A2")?.s,
    head: J.cell("A4")?.s,
    t: J.cell("F5")?.s,
    d: J.cell("B5")?.s,
    n: J.cell("E5")?.s,
  };
  const Y = input.settings.year;

  const make = (name: string, widths: number[], title: string, note: string) => {
    const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("");
    wb.addSheet(
      name,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheetPr><tabColor rgb="FF9E9E9E"/></sheetPr><dimension ref="A1"/><sheetViews><sheetView showGridLines="false" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData/><pageMargins left="0.4" right="0.4" top="1" bottom="1" header="0.5" footer="0.5"/></worksheet>`,
    );
    const sh = wb.sheet(name);
    sh.set("A1", title, st.title);
    sh.set("A2", note, st.note);
    return sh;
  };
  const table = (sh: Sheet, start: number, title: string | null, headers: string[], kinds: Kind[], rows: CellValue[][]) => {
    let r = start;
    if (title) sh.set(`A${r++}`, title, st.head);
    headers.forEach((h, i) => sh.set(`${String.fromCharCode(65 + i)}${r}`, h, st.head));
    r++;
    if (!rows.length) sh.set(`A${r++}`, "(tidak ada)", st.t);
    for (const row of rows) {
      row.forEach((v, i) => {
        const k = kinds[i];
        const val = k === "d" && typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? excelSerial(v) : v;
        sh.set(`${String.fromCharCode(65 + i)}${r}`, val, st[k]);
      });
      r++;
    }
    return r + 1;
  };
  const bulan = (m: number) => BULAN[m - 1] ?? String(m);

  // 1. Jurnal UMUM lengkap: nomor nota & yang dibatalkan.
  const LJ = make(
    "LAMPIRAN JURNAL",
    [12, 11, 14, 18, 26, 26, 14, 50, 18, 22, 12],
    `LAMPIRAN — JURNAL UMUM ${Y} (LENGKAP)`,
    `Dari aplikasi Kopi Parang Keuangan, ${meta.generatedAt}. Termasuk nomor nota dan jurnal yang dibatalkan; yang aktif juga ada di sheet JURNAL.`,
  );
  table(
    LJ, 4, null,
    ["No. Bukti", "Tanggal", "No. Nota", "Status", "Akun Debet", "Akun Kredit", "Nominal", "Keterangan", "Tag Event", "Sub Akun / Pihak", "Jatuh Tempo"],
    ["t", "d", "t", "t", "t", "t", "n", "t", "t", "t", "d"],
    meta.journalLog.map((j) => [
      j.voucherNo, j.date, j.receiptNo || null, j.voidedAt ? `Dibatalkan ${j.voidedAt}` : "Aktif",
      j.debit, j.credit, j.amount, j.description, j.event || null, j.party || null, j.dueDate,
    ]),
  );

  // 2. Bon karyawan per orang (di OMZET HARIAN hanya total per hari).
  const LB = make(
    "LAMPIRAN BON",
    [12, 30, 14],
    `LAMPIRAN — BON KARYAWAN ${Y}`,
    "Rincian per karyawan. Kolom Bon Karyawan di OMZET HARIAN = jumlah per tanggal.",
  );
  table(
    LB, 4, null, ["Tanggal", "Karyawan", "Nominal"], ["d", "t", "n"],
    input.daily.flatMap((d) => d.bons.map((b) => [d.date, b.party, b.amount] as CellValue[])),
  );

  // 3. Data lain.
  const L = make(
    "LAMPIRAN DATA LAIN",
    [30, 18, 18, 18, 40],
    `LAMPIRAN — DATA LAIN ${Y}`,
    "Data aplikasi yang tidak punya kolom di format Excel v2.",
  );
  const S = input.settings;
  let r = table(L, 4, "Pengaturan tambahan", ["Parameter", "Nilai"], ["t", "n"], [
    ["Batas selisih tunai (status Omzet Harian)", S.cashDiffThreshold],
    ["Nota wajib mulai (0 = tidak wajib)", meta.receiptRequiredFrom],
    ["Laporan disusun oleh", meta.preparedBy],
    ["Laporan disetujui oleh", meta.approvedBy],
    ["Toleransi selisih pembelian Parang-ops", `${+(S.opsPurchaseTolerancePct * 100).toFixed(2)}%`],
    ["Toleransi selisih penjualan Parang-ops", `${+(S.opsSalesTolerancePct * 100).toFixed(2)}%`],
  ]);
  r = table(L, r, "Angka Parang-ops (diketik saat tutup buku)", ["Bulan", "Nilai stok", "Total pembelian", "Total penjualan", "Catatan"], ["t", "n", "n", "n", "t"],
    meta.ops.map((o) => [bulan(o.month), num(o.stockValue), num(o.purchasesTotal), num(o.salesTotal), o.note]));
  r = table(L, r, "SSPD PBJT", ["Bulan", "Omzet dilaporkan", "PBJT dibayar", "No. SSPD", "Tanggal lapor"], ["t", "n", "n", "t", "d"],
    meta.taxFilings.map((t) => [bulan(t.month), num(t.reportedRevenue), num(t.pbjtPaid), t.sspdNo, t.filedOn]));
  r = table(L, r, "Riwayat tutup buku", ["Bulan", "Ditutup", "Dibuka kembali"], ["t", "t", "t"],
    meta.closings.map((c) => [bulan(c.month), c.closedAt, c.reopenedAt]));
  r = table(L, r, "Cocokkan saldo kas", ["Tanggal", "Akun", "Saldo aplikasi", "Saldo sebenarnya", "Selisih", "Penjelasan"], ["d", "t", "n", "n", "n", "t"],
    meta.reconciliations.map((c) => [c.date, c.account, c.bookBalance, c.actualBalance, c.actualBalance - c.bookBalance, c.note]));
  r = table(L, r, "Pihak (karyawan, supplier, dll.)", ["Nama", "Jenis", "Status", "Cicilan per bulan"], ["t", "t", "t", "n"],
    meta.parties.map((p) => [p.name, p.type, p.isActive ? "Aktif" : "Nonaktif", num(p.monthlyInstallment)]));
  r = table(L, r, "Event", ["Nama", "Tanggal mulai", "Catatan"], ["t", "d", "t"],
    meta.events.map((e) => [e.name, e.startDate, e.notes]));
  r = table(L, r, "Catatan event", ["Event", "Tanggal", "Catatan"], ["t", "t", "t"],
    meta.events.flatMap((e) => e.log.map((n) => [e.name, n.date, n.note] as CellValue[])));
  const inactive = Object.entries(meta.accountMeta).filter(([, m]) => m.isActive === false);
  r = table(L, r, "Akun nonaktif", ["Kode", "Nama"], ["t", "t"],
    inactive.map(([code]) => [code, input.accounts.find((a) => a.code === code)?.name ?? ""]));
  r = table(L, r, "Aset tetap dibatalkan", ["Nama", "Tgl perolehan", "Harga", "Masa manfaat", "Dibatalkan"], ["t", "d", "n", "n", "t"],
    meta.voidedAssets.map((a) => [a.name, a.acquiredOn, a.cost, a.usefulLifeYears, a.voidedAt]));
  table(L, r, "Teks CALK yang diubah di aplikasi", ["No", "Judul", "Isi"], ["n", "t", "t"],
    meta.reportNotes.map((n) => [n.sortOrder, n.title, n.body]));
}
