// CALK — Catatan atas Laporan Keuangan (sheet CALK Excel v2). Teks per bagian disimpan di report_notes;
// {placeholder} di dalam teks diisi angka laporan saat dibaca, seperti rumus "Rp "&TEXT(NERACA!D7,...) di Excel.
import prisma from "../prismaClient";
import { SessionUser } from "../middleware/auth";
import { badRequest } from "../utils/httpError";
import { BULAN } from "../engine/engine";
import { computeReport } from "./ledgerService";
import { getFirstFiscalYear } from "./settingsService";
import { balanceSheetByMaturity, listPartyBalances } from "./partyBalanceService";
import { todayJakarta, yearOf } from "../utils/dates";
import { logAudit } from "./auditService";

export interface NoteSection {
  title: string;
  body: string;
}

/** Template bawaan = teks sheet CALK Excel v2; angka diganti placeholder. Paragraf dipisah baris baru. */
export const DEFAULT_SECTIONS: NoteSection[] = [
  {
    title: "UMUM",
    body: "{usaha} adalah usaha cafe & kedai kopi yang juga menyelenggarakan event. Laporan ini disajikan dalam Rupiah penuh.",
  },
  {
    title: "DASAR PENYUSUNAN",
    body:
      "Laporan disusun dengan basis akrual dan biaya historis, mengacu pada SAK EMKM (Standar Akuntansi Keuangan Entitas Mikro, Kecil, dan Menengah). Laporan arus kas dan perubahan ekuitas disajikan sebagai informasi tambahan.\n" +
      "Periode yang dilaporkan dibatasi s.d. bulan tutup buku; bulan sesudahnya belum lengkap dan tidak disajikan.",
  },
  {
    title: "KEBIJAKAN AKUNTANSI PENTING",
    body:
      "a. Pendapatan cafe diakui sebesar omzet bersih harian (omzet POS dikurangi selisih tunai yang tak terjelaskan dan selisih EDC). Konsumsi pemilik (bill owner) diperlakukan sebagai prive.\n" +
      "b. Pajak restoran (PBJT) disajikan sebagai pengurang pendapatan. Estimasi kurang bayar diakui sebagai Utang Pajak Daerah bila diaktifkan di Pengaturan.\n" +
      "c. Persediaan: {catatan_persediaan}\n" +
      "d. Aset tetap dicatat sebesar harga perolehan dan disusutkan garis lurus mulai bulan setelah perolehan.{catatan_masa_manfaat}",
  },
  {
    title: "KAS DAN SETARA KAS",
    body:
      "Saldo per tanggal laporan: Rp {kas_total} (tunai Rp {kas_tunai}, bank Rp {kas_bank}, kas kecil Rp {kas_kecil}). " +
      "Saldo kas tunai perlu didukung berita acara kas opname.{catatan_bank}",
  },
  {
    title: "PIUTANG",
    body:
      "Piutang usaha Rp {piutang_usaha} merupakan omzet yang belum diterima (setoran tunai H+1 / settlement EDC). " +
      "Piutang lain-lain Rp {piutang_lain}.{catatan_piutang_panjang}{catatan_piutang_tempo}",
  },
  {
    title: "ASET TETAP",
    body:
      "Harga perolehan Rp {aset_harga}, akumulasi penyusutan Rp {aset_akumulasi}.{catatan_aset_lama}",
  },
  {
    title: "UTANG",
    body:
      "Utang usaha dan utang lain-lain jangka pendek Rp {utang_pendek}. Pinjaman jangka panjang: Rp {utang_jp_tempo} jatuh tempo dalam 12 bulan " +
      "(disajikan sebagai jangka pendek) dan Rp {utang_jp} jatuh tempo sesudahnya.{catatan_utang_jp}",
  },
  {
    title: "KEWAJIBAN PAJAK",
    body:
      "{catatan_pbjt} Estimasi PBJT kurang bayar s.d. tanggal laporan Rp {pbjt_kurang_bayar} (belum termasuk sanksi). " +
      "Kewajiban PPh atas usaha tidak dicatat dalam laporan ini.",
  },
  {
    title: "EKUITAS",
    body: "Modal pemilik awal tahun ditetapkan sebagai selisih aset dan liabilitas per 1 Januari. Prive s.d. tanggal laporan Rp {prive}.",
  },
  {
    title: "KEJADIAN PENTING",
    body: "{catatan_event}",
  },
];

const rupiah = (n: number) => (Math.round(n) || 0).toLocaleString("id-ID"); // || 0: cegah "-0"

/** Angka yang bisa dipakai di teks CALK. Label tampil di layar edit sebagai daftar placeholder. */
async function noteVariables(asOf?: string) {
  const { settings, result: R, provisional } = await computeReport(asOf);
  const B = R.balanceSheet.closing;
  const BLN = R.closedMonth;
  const firstYear = await getFirstFiscalYear();
  const lastDay = asOf ? Number(asOf.slice(8)) : BLN ? new Date(Date.UTC(R.year, BLN, 0)).getUTCDate() : 0;
  let pbjtUnderpaid = 0;
  for (let m = 1; m <= BLN; m++) pbjtUnderpaid += R.tax[m].underpaid;
  // Kalimat PBJT dari data SSPD bulan yang sudah ditutup, bukan teks tetap (lihat audit simulasi 2025).
  let recorded = 0, reported = 0, unfiled = 0;
  for (let m = 1; m <= BLN; m++) {
    const t = R.tax[m];
    if (!t.recordedRevenue) continue;
    if (t.reportedRevenue == null) { unfiled++; continue; }
    recorded += t.recordedRevenue;
    reported += t.reportedRevenue;
  }
  const pbjtNote = [
    reported < recorded
      ? `Omzet yang dilaporkan untuk PBJT Rp ${rupiah(reported)}, lebih rendah dari omzet tercatat Rp ${rupiah(recorded)} pada bulan yang sama.`
      : recorded ? "Omzet yang dilaporkan untuk PBJT sama dengan omzet tercatat." : "",
    unfiled ? `Data SSPD belum diisi untuk ${unfiled} bulan.` : "",
  ].filter(Boolean).join(" ") || "Belum ada data SSPD.";
  // Persediaan: bulan yang nilai stok akhirnya sudah diisi di Tutup Buku vs yang belum.
  const noStock: string[] = [];
  for (let m = 1; m <= BLN; m++) if (R.opsCheck[m]?.stockValue == null) noStock.push(BULAN[m - 1]);
  const stockPolicy = "HPP = persediaan awal + pembelian − persediaan akhir, dengan nilai stok akhir bulan yang diisi saat tutup buku.";
  const inventoryNote = !BLN || !noStock.length ? stockPolicy
    : noStock.length === BLN ? "pembelian bahan baku langsung dibebankan karena nilai stok akhir bulan belum diisi."
    : `${stockPolicy} Untuk ${noStock.join(", ")} nilai stok belum diisi, sehingga pembelian langsung dibebankan.`;
  const lives = new Map<number, string[]>();
  for (const a of R.assets) lives.set(a.usefulLifeYears, [...(lives.get(a.usefulLifeYears) ?? []), a.name]);
  const lifeNote = [...lives].sort(([a], [b]) => a - b).map(([y, names]) => `${y} tahun (${names.join(", ")})`).join("; ");
  // Piutang lewat jatuh tempo per tanggal laporan.
  const today = todayJakarta();
  const reportDate = asOf ?? (BLN ? `${R.year}-${String(BLN).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}` : null);
  const late = reportDate
    ? (await listPartyBalances(reportDate < today ? reportDate : today)).rows.filter((r) => r.kind === "PIUTANG" && r.overdue > 0)
    : [];
  const lateNote = late.length
    ? ` Piutang lewat jatuh tempo Rp ${rupiah(late.reduce((a, r) => a + r.overdue, 0))} (${late.map((r) => r.party).join(", ")}); belum dibentuk cadangan kerugian piutang.`
    : "";
  const M = await balanceSheetByMaturity(R, asOf);
  const worstEvent = R.events.filter((e) => e.profit < 0).sort((a, b) => a.profit - b.profit)[0];
  const vars: { key: string; label: string; value: string }[] = [
    { key: "usaha", label: "Nama usaha", value: settings.businessName },
    { key: "tahun", label: "Tahun buku", value: String(R.year) },
    { key: "periode", label: "Periode laporan", value: BLN ? `1 Januari – ${lastDay} ${BULAN[BLN - 1]} ${R.year}` : "–" },
    { key: "pendapatan_bersih", label: "Pendapatan bersih s.d. tutup buku", value: rupiah(R.profitLossTotal.netRevenue) },
    { key: "laba_bersih", label: "Laba (rugi) bersih s.d. tutup buku", value: rupiah(R.profitLossTotal.netProfit) },
    { key: "kas_total", label: "Total kas", value: rupiah(B.cashOnHand + B.cashInBank + B.pettyCash) },
    { key: "kas_tunai", label: "Kas tunai", value: rupiah(B.cashOnHand) },
    { key: "kas_bank", label: "Kas di bank", value: rupiah(B.cashInBank) },
    { key: "kas_kecil", label: "Kas kecil (warung)", value: rupiah(B.pettyCash) },
    {
      key: "catatan_bank", label: "Kalimat otomatis bila saldo bank negatif",
      value: B.cashInBank < 0 ? " Saldo bank menurut catatan negatif, sehingga wajib direkonsiliasi dengan rekening koran." : "",
    },
    { key: "piutang_usaha", label: "Piutang usaha", value: rupiah(B.receivables) },
    { key: "piutang_lain", label: "Piutang lain-lain", value: rupiah(B.otherReceivables) },
    { key: "catatan_piutang_tempo", label: "Kalimat otomatis bila ada piutang lewat jatuh tempo", value: lateNote },
    {
      key: "catatan_piutang_panjang", label: "Kalimat otomatis bila ada piutang di atas 12 bulan",
      value: M.closing.longTermReceivables ? ` Dari jumlah itu, Rp ${rupiah(M.closing.longTermReceivables)} jatuh tempo lebih dari 12 bulan dan disajikan sebagai aset tidak lancar.` : "",
    },
    { key: "utang_pendek", label: "Utang usaha + utang lain-lain (≤ 12 bulan)", value: rupiah(M.closing.accountsPayable + M.closing.otherPayables) },
    { key: "utang_jp_tempo", label: "Utang jangka panjang yang jatuh tempo ≤ 12 bulan", value: rupiah(M.closing.longTermDue) },
    { key: "utang_jp", label: "Utang yang jatuh tempo > 12 bulan", value: rupiah(M.closing.longTermPayables) },
    {
      key: "catatan_utang_jp", label: "Kalimat otomatis bila cicilan/jatuh tempo pinjaman belum diisi",
      value: M.unknownMaturity.length
        ? ` Jadwal pembayaran ${M.unknownMaturity.map((u) => u.party || "pihak belum dipilih").join(", ")} belum diisi, sehingga seluruh sisanya disajikan sebagai jangka panjang.`
        : "",
    },
    { key: "catatan_persediaan", label: "Kalimat otomatis kebijakan persediaan (nilai stok Tutup Buku)", value: inventoryNote },
    { key: "catatan_masa_manfaat", label: "Kalimat otomatis masa manfaat dari Daftar Aset Tetap", value: lifeNote ? ` Masa manfaat: ${lifeNote}.` : "" },
    { key: "aset_harga", label: "Harga perolehan aset tetap", value: rupiah(B.equipment) },
    { key: "aset_akumulasi", label: "Akumulasi penyusutan", value: rupiah(-B.accumulatedDepreciation) },
    {
      key: "catatan_aset_lama", label: "Kalimat otomatis bila alat lama belum dicatat",
      value: R.assets.some((a) => yearOf(a.acquiredOn) < firstYear)
        ? ""
        : ` Aset yang dimiliki sebelum ${firstYear} belum diinventarisasi sehingga belum tercermin di laporan ini.`,
    },
    { key: "aset_nilai_buku", label: "Nilai buku aset tetap", value: rupiah(B.nonCurrentAssets) },
    { key: "catatan_pbjt", label: "Kalimat otomatis omzet dilaporkan vs tercatat (SSPD)", value: pbjtNote },
    { key: "pbjt_kurang_bayar", label: "Estimasi PBJT kurang bayar s.d. tutup buku", value: rupiah(pbjtUnderpaid) },
    { key: "modal_awal", label: "Modal pemilik awal tahun", value: rupiah(B.ownerCapital) },
    { key: "prive", label: "Prive s.d. tutup buku", value: rupiah(-B.prive) },
    { key: "event_rugi_nama", label: "Event dengan rugi terbesar", value: worstEvent?.name ?? "–" },
    {
      key: "event_rugi_bulan", label: "Bulan event rugi terbesar",
      value: worstEvent ? BULAN[Number(worstEvent.firstDate.slice(5, 7)) - 1] : "–",
    },
    { key: "event_rugi_nominal", label: "Nominal rugi event terbesar", value: worstEvent ? rupiah(-worstEvent.profit) : "0" },
    {
      key: "catatan_event", label: "Kalimat otomatis event dengan rugi terbesar",
      value: worstEvent
        ? `${worstEvent.name} (${BULAN[Number(worstEvent.firstDate.slice(5, 7)) - 1]}) menghasilkan rugi Rp ${rupiah(-worstEvent.profit)}.`
        : "Tidak ada event yang merugi pada periode ini.",
    },
  ];
  return { year: R.year, closedMonth: BLN, provisional, vars };
}

export const renderNote = (body: string, values: Record<string, string>) =>
  body.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? values[k] : m));

export async function getNotes(asOf?: string) {
  const { year, closedMonth, provisional, vars } = await noteVariables(asOf);
  const rows = await prisma.reportNote.findMany({ where: { fiscalYear: year }, orderBy: { sortOrder: "asc" } });
  const sections: NoteSection[] = rows.length ? rows.map((r) => ({ title: r.title, body: r.body })) : DEFAULT_SECTIONS;
  const values = Object.fromEntries(vars.map((v) => [v.key, v.value]));
  return {
    year, closedMonth, provisional, isDefault: !rows.length, variables: vars,
    sections: sections.map((s) => ({ ...s, rendered: renderNote(s.body, values) })),
  };
}

/** Simpan seluruh bagian CALK tahun buku aktif (owner). Kirim `sections: null` untuk kembali ke template bawaan. */
export async function saveNotes(user: SessionUser, sections: NoteSection[] | null) {
  const { year } = await noteVariables();
  if (sections !== null) {
    if (!Array.isArray(sections) || !sections.length) throw badRequest("CALK minimal berisi satu bagian.");
    for (const s of sections) {
      if (!s?.title?.trim() || !s?.body?.trim()) throw badRequest("Judul dan isi setiap bagian CALK wajib diisi.");
    }
  }
  await prisma.$transaction(async (tx) => {
    const before = await tx.reportNote.findMany({ where: { fiscalYear: year }, orderBy: { sortOrder: "asc" } });
    await tx.reportNote.deleteMany({ where: { fiscalYear: year } });
    if (sections) {
      await tx.reportNote.createMany({
        data: sections.map((s, i) => ({ fiscalYear: year, sortOrder: i + 1, title: s.title.trim(), body: s.body.trim(), updatedById: user.id })),
      });
    }
    const after = await tx.reportNote.findMany({ where: { fiscalYear: year }, orderBy: { sortOrder: "asc" } });
    await logAudit(tx, { userId: user.id, tableName: "report_notes", recordId: String(year), action: "UPDATE", before, after });
  });
}
