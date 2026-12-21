// Sewa otomatis (K5, keputusan owner 21 Des 2026): harga sewa disepakati per tahun, dibayar per bulan.
// Setiap bulan sewa menjadi utang ke pemilik tempat: Dr Biaya Sewa Tempat / Cr Utang Usaha Lancar, tanggal 1
// (supaya pembayaran kapan pun di bulan itu memotong tagihan yang benar), jatuh tempo pada tanggal yang diatur.
// Pembayarannya jurnal biasa (tombol cepat "Bayar sewa"): Dr Utang Usaha Lancar / Cr kas, pihak yang sama.
import type { EngineJournal, EngineSettings } from "./types";

export const RENT_DEBIT = "Biaya Sewa Tempat";
export const RENT_CREDIT = "Utang Usaha Lancar";
const BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const pad2 = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Sewa per bulan = harga per tahun ÷ 12, dibulatkan ke rupiah. */
export const rentPerMonth = (annual: number) => Math.round(annual / 12);

/**
 * Tagihan sewa bulanan tahun buku ini, hanya untuk bulan yang tanggal 1-nya sudah lewat (`through`), supaya
 * bulan yang belum datang tidak muncul sebagai utang. Tanpa pengaturan sewa = kosong (angka patokan tetap).
 */
export function rentAccruals(settings: EngineSettings): EngineJournal[] {
  const r = settings.rent;
  if (!r || r.annual <= 0 || r.startMonth < 1 || r.startMonth > 12) return [];
  const Y = settings.year;
  const amount = rentPerMonth(r.annual);
  const out: EngineJournal[] = [];
  for (let m = r.startMonth; m <= 12; m++) {
    const date = `${Y}-${pad2(m)}-01`;
    if (date > r.through) break;
    out.push({
      voucherNo: `SEWA-${Y}-${pad2(m)}`, date, debit: RENT_DEBIT, credit: RENT_CREDIT, amount,
      description: `Sewa tempat bulan ${BULAN[m - 1]} ${Y}`, event: "", party: r.party, receiptNo: "",
      dueDate: `${Y}-${pad2(m)}-${pad2(Math.min(r.dueDay, lastDay(Y, m)))}`, sourceType: "rent", sourceRef: `${Y}-${pad2(m)}`,
    });
  }
  return out;
}
