# Kopi Parang Keuangan — konteks untuk Claude Code

Web app akuntansi Kopi Parang (kedai kopi, Solo), pengganti file Excel `KOPI_PARANG_LAPORAN_KEUANGAN_2026_v2.xlsx`.
Stack sama dengan Parang-ops: **React 18 + TS + Tailwind (Vite)** di `frontend/`, **Express + TS + Prisma +
PostgreSQL** di `backend/`.

Sumber kebenaran: `docs/SPESIFIKASI.md`. Kalau kode dan spesifikasi berbeda, ikuti spesifikasi
(atau tanyakan ke owner), lalu perbarui yang salah.

**Baca dulu sebelum mengerjakan:**
- `.agents/business-logic.md` — batas dengan Parang-ops, alur data, angka patokan, constraint, hak akses
- `.agents/tech-stack-backend.md` — struktur & aturan backend
- `.agents/tech-stack-frontend.md` — struktur & aturan frontend

## Aplikasi ini BERDIRI SENDIRI

| | Parang-ops (repo lain) | Kopi Parang Keuangan (repo ini) |
| --- | --- | --- |
| Mencatat | Barang: stok, pembelian, repack, prep, resep, HPP per menu, absensi | Uang: omzet harian, setoran, jurnal, aset tetap, pajak, laporan |
| Majoo | Import Excel "Laporan Penjualan Produk" | Tidak ada koneksi. Angka tutup kasir diketik kasir |
| Login | Username + password (akun sendiri; peran OWNER/ADMIN/OPS) | Username + password (akun sendiri; peran OWNER/ADMIN/KASIR) |

- **Jangan** menambah koneksi ke Majoo atau Parang-ops (API, import file, tabel/database bersama, SSO, sinkron akun).
- **Jangan** menambah modul stok/resep/absensi di sini. Laba/kas/utang hanya dihitung di sini.
- Satu-satunya jembatan: 3 angka bulanan Parang-ops yang diketik manual di Tutup Buku (`ops_monthly_figures`).

## Peta kode

```
backend/src/engine/engine.ts     mesin hitung murni (compute, calcDay, generalLedger) — asal port prototype/engine.js;
                                 kini jurnal otomatis dibuat untuk semua bulan berdata, sama seperti sheet JURNAL Excel
backend/src/engine/provisional.ts laporan SEMENTARA per tanggal (?asOf=), memotong data lalu memakai compute()
backend/src/services/            business logic + Prisma + audit (ledgerService memuat DB → input mesin)
backend/src/routes/index.ts      semua route + hak akses per peran
backend/prisma/schema.prisma     model data; seed.ts = data dummy, seed-legacy.ts = impor file Excel v2 langsung (excelData.ts)
backend/src/services/backupExcel/ cadangan Excel format v2 (olah XML template backend/templates/laporan-keuangan-v2.xlsx)
frontend/src/pages/              satu halaman per menu
frontend/src/components/reports/ ReportTable + buildRows (tampilan & ekspor dari definisi yang sama)
```

## Menjalankan

```
cd backend && npm run dev            # API :4100 (butuh .env, lihat .env.example)
cd frontend && npm run dev           # UI :5174
cd backend && npm run akun -- daftar # akun: daftar | siapkan | reset <username> | buat-owner <username> "Nama"
cd backend && npm run online -- status # database ASLI: status | migrasi | akun <perintah>
cd backend && npm run check:patokan  # harus "Semua angka cocok"
cd backend && npm run check:backup   # cadangan Excel format v2: harus "Semua pemeriksaan cocok"
cd backend && npx tsc --noEmit       # typecheck backend
cd frontend && npm run build         # typecheck + build frontend
```

## Database

- `backend/.env` = database LOKAL (PostgreSQL di localhost, data dummy dari `npm run seed`). Semua development dan uji coba di sini.
- `backend/.env.online` = database ASLI di Supabase, hanya lewat `npm run online`. Jangan dipakai untuk uji coba.
- Rilis: uji di lokal → cadangkan database asli → `npm run online -- migrasi` → push `main` (Vercel tidak menjalankan migrasi).

## Angka patokan (tutup buku September 2026)

Pendapatan bersih Jan–Sep 795.505.902 · Laba kotor 456.926.368 · Laba bersih −54.996.702 ·
Total aset 101.739.014 · Liabilitas 74.619.781 · Ekuitas 27.119.233 · Omzet bersih/hari buka 3.179.317.

## Aturan kerja

- Nominal selalu integer rupiah (BigInt di database), bukan float.
- Jurnal OTOMATIS/PENYESUAIAN dibuat ulang mesin; jangan diinput atau diimpor.
- Hapus = soft delete (`voided_at`); bulan yang ditutup terkunci (HTTP 423). Pengecualian satu-satunya: Reset data
  (`services/resetService.ts`, owner) yang mengosongkan semua transaksi; audit log tidak pernah dihapus.
- Tahun buku per permintaan: header `X-Fiscal-Year` → `getActiveSettings()` (AsyncLocalStorage, `utils/fiscalContext.ts`);
  tanpa header = tahun terbaru. Saldo awal tahun ke-2 dst. dihitung dari saldo akhir Desember tahun sebelumnya
  (`ledgerService.openingFromPreviousYear` + `carryForwardOpening`), tidak disimpan. Lihat spesifikasi Logika 13.
- Setiap mutasi menulis `audit_logs`.
- Kalau mengubah `backend/src/engine/`, jalankan `npm run check:patokan` sebelum selesai, dan samakan
  `frontend/src/utils/calcDay.ts` jika rumus omzet harian berubah.
- Repo berisi data keuangan asli: harus **private**. Jangan commit kredensial atau file `.env`.

## Belum dikerjakan (lihat fase di spesifikasi)

- 2FA (TOTP) untuk owner/admin: server dan layar login sudah mendukung, tapi belum ada layar untuk mengaktifkannya.
- Hapus kolom `users.pin_hash` (sisa login PIN) setelah semua server memakai versi username + password.
