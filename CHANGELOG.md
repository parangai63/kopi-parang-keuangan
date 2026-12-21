# Perubahan

## 21 Desember 2026: branch `owner` (perubahan owner digabung dengan `main`)

- Arus kas memakai penelusuran asal tagihan dari `main`; pembayaran **Beban Dibayar di Muka** tetap mengikuti beban amortisasinya.
  Keduanya hanya untuk jurnal yang dicatat sejak rilis 20 Des 2026, jadi laporan lama tidak bergeser.
- Wajib pihak dan peringatan sebelum simpan kini membaca semua baris jurnal multi-baris.
- **Perlu migrasi** `20261220000000_installment_and_signers` sebelum branch ini dipakai di database asli.

## 21 Desember 2026: sewa otomatis

- Pengaturan baru **Sewa otomatis**: harga sewa per tahun, mulai bulan, tanggal jatuh tempo, pemilik tempat. Setiap tanggal 1
  aplikasi mencatat Biaya Sewa Tempat (1/12 harga tahunan) sebagai utang ke pemilik tempat, jadi laba bulanan rata.
- Tombol cepat **Bayar sewa** di Jurnal untuk melunasinya; tunggakan tampil di Utang & Piutang, pembayarannya di baris sewa Arus Kas.
- Bulan yang sudah ditutup tidak berubah; tanpa pengaturan sewa tidak ada yang berubah. `engine` berubah (angka patokan tetap).
- **Perlu migrasi** `20261222000000_rent_schedule` (menambah 4 kolom di `settings`, nilai awal = tidak aktif).

## 21 Desember 2026: foto nota

- Form Jurnal punya isian **Foto nota** (bisa langsung dari kamera HP). Foto dikecilkan di browser lalu disimpan di database,
  sama seperti Parang-ops. Di daftar Jurnal ada ikon kamera untuk membukanya.
- Nota wajib kini terpenuhi oleh nomor nota **atau** foto nota. Data lama tidak berubah.
- **Perlu migrasi** `20261221000000_journal_receipts` (menambah tabel `journal_receipts` saja).

## 20 Desember 2026: terhubung dengan Parang-ops

- **Tutup Buku** punya tombol **Ambil dari Parang-ops**: nilai stok akhir, total pembelian, dan penjualan Majoo terisi
  dari Parang-ops. Form hanya diisi; admin mengecek lalu menyimpan seperti biasa. Nilai stok dikosongkan bila Parang-ops
  tidak menyimpan nilai akhir bulan itu, dan penjualan dikosongkan bila impor Majoo belum mencakup semua hari.
- Endpoint baru `GET /api/integration/revenue` untuk kartu **Food Cost %** di Dashboard Owner Parang-ops: pendapatan
  bersih per rentang tanggal, sama dengan Laba Rugi untuk satu bulan penuh. Baca saja, dengan kunci rahasia.
- Perlu tiga variabel di Vercel: `KPK_INTEGRATION_KEY`, `KPK_PARANG_OPS_URL`, `KPK_PARANG_OPS_KEY`. Tanpa itu
  integrasi mati dan semua tetap seperti sebelumnya. Tidak perlu migrasi.

## 20 Desember 2026: jurnal multi-baris

- Form Jurnal punya **+ Pecah sisi kredit / debet**: satu transaksi bisa dibayar dari beberapa akun, mis. belanja
  Rp1 jt = Rp400 rb tunai + Rp600 rb utang, atau gaji Rp3 jt = Rp2,5 jt kas + Rp500 rb potong bon. Akun utama mendapat sisanya.
- Di daftar Jurnal tampil sebagai beberapa baris dengan nomor bukti yang sama (baris lanjutan bertanda ↳). Laporan, arus kas,
  utang per pihak, dan cadangan Excel membaca tiap pasangan. Jurnal lama tidak berubah. Tidak perlu migrasi.

## 20 Desember 2026: beli aset cukup dicatat sekali

- Form **Aset Tetap** punya isian **Dibayar dari** (kas/bank atau utang), pihak, nomor nota, dan jatuh tempo. Jurnal
  pembeliannya (Dr Peralatan) dibuat otomatis, ikut berubah bila asetnya diubah, dan ikut batal bila asetnya dibatalkan.
- Jurnal itu ditandai "dari Aset Tetap" di menu Jurnal dan hanya bisa diubah lewat asetnya. Pembelian yang sudah
  dijurnal sendiri: pilih "Sudah dicatat di Jurnal". Alat lama tetap tanpa jurnal (saldo awal). Tidak perlu migrasi.
- Aturan repo: koneksi ke Parang-ops kini diperbolehkan untuk data yang dibutuhkan (Majoo tetap tidak).

## 19 Desember 2026: utang & piutang 12 bulan di Neraca, dan tanda tangan laporan

- **Neraca**: utang dan piutang dibagi menjadi jatuh tempo dalam 12 bulan dan sesudahnya, dari **Cicilan / bulan** di
  menu Pihak atau jatuh tempo di jurnal. Total aset, total liabilitas, dan ekuitas tidak berubah.
- **CALK**: bagian baru "Utang"; piutang di atas 12 bulan disebut di bagian Piutang.
- **Tanda tangan**: nama penyusun dan penyetuju diisi di Pengaturan, tercetak di akhir laporan resmi (Excel dan PDF).
- **PDF**: tanda minus di teks CALK tidak lagi membuat satu paragraf renggang dan terpotong.
- **Perlu migrasi** `20261220000000_installment_and_signers` (hanya menambah tiga kolom). Jalankan
  `npx prisma migrate deploy` SEBELUM deploy; tanpa kolom ini seluruh aplikasi error.

## 19 Desember 2026: baris arus kas dan teks CALK

- **Arus kas**: bayar utang supplier masuk ke baris barang yang dulu dibeli (bahan baku, peralatan, dst.), dan sewa
  dibayar di muka masuk "Pembayaran sewa"; dulu keduanya masuk "beban operasional lainnya". Kas akhir, laba rugi, dan
  neraca tidak berubah. Alat yang dibeli kredit kini masuk aktivitas investasi. Aturan: spesifikasi Logika 6.
- **CALK**: kebijakan persediaan, masa manfaat aset, dan piutang lewat jatuh tempo memakai kalimat otomatis dari data
  (`{catatan_persediaan}`, `{catatan_masa_manfaat}`, `{catatan_piutang_tempo}`).
- `engine.ts` berubah hanya di pengelompokan baris arus kas. Bagian ini tidak perlu migrasi.

## 18 Desember 2026: perbaikan dari simulasi omzet Rp100–200 juta/bulan

- **Utang/piutang wajib pihak**: jurnal ke akun utang/piutang (kecuali Utang PBJT) ditolak tanpa pihak, di form dan server.
- **Tutup buku**: nilai stok akhir Rp 0 harus dikonfirmasi owner (`ackZeroStock`), supaya HPP tidak salah karena stok lupa diisi.
- **Peringatan sebelum simpan jurnal** (tidak memblokir, `POST /journal/precheck`): tanggal setelah hari ini, kas
  menjadi minus, dan pelunasan melebihi sisa utang/piutang pihak.
- **Ringkasan**: peringatan utang lewat jatuh tempo; laba bersih tidak hijau bila gaji/sewa/stok belum lengkap atau di
  bawah target margin; kartu Total kas menyebut Kas Warung dan merah bila ada kas minus.
- **Audit simulasi setahun (2025)**: ekspor Excel menyimpan kolom angka sebagai angka (format ribuan, kurung untuk
  negatif, persen), bukan teks; CALK bagian Kewajiban Pajak dan Kejadian Penting memakai kalimat otomatis dari data
  (`{catatan_pbjt}`, `{catatan_event}`) menggantikan teks tetap yang bisa salah; Ringkasan menampilkan piutang lewat
  jatuh tempo; tabel laporan di layar sempit tidak lagi menutupi sebagian angka saat digeser.
- `engine.ts` dan struktur database tidak berubah, tidak perlu migrasi. Rumus PBJT tidak diubah; usulan perubahannya
  disimpan di branch `simpan/perbaikan-pajak`.

## 17 Desember 2026: pelunasan supplier di Arus Kas

- Pelunasan Utang Usaha tidak lagi selalu masuk "beban operasional lainnya", tetapi mengikuti asal tagihannya (bahan baku,
  gaji, alat, dan seterusnya). Total arus kas dan laporan lain tidak berubah. Pilih pihak yang sama saat membeli dan melunasi.
- Hanya untuk jurnal yang dicatat sejak rilis 20 Des 2026 (`CASH_FLOW_BY_SOURCE_FROM`): pelunasan yang sudah ada tetap di
  baris lamanya, jadi tidak ada angka laporan yang bergeser.
- `engine.ts` berubah (angka patokan tetap). Tidak perlu migrasi.

## 17 Desember 2026: utang & piutang per pihak

- Menu baru **Utang & Piutang**: sisa per supplier, karyawan, atau pemberi pinjaman, rincian tagihannya, dan jatuh tempo.
- Jurnal yang menambah utang/piutang bisa diisi **Jatuh tempo**. Pelunasan otomatis memotong tagihan paling lama dulu.
- **Perlu migrasi** `20261219000000_journal_due_date` (hanya menambah satu kolom). Jalankan
  `npx prisma migrate deploy` SEBELUM deploy; tanpa kolom ini seluruh laporan error. `engine.ts` tidak berubah.

## 17 Desember 2026: nota wajib

- Owner bisa mengatur **Nota wajib mulai** di Pengaturan. Pengeluaran mulai nominal itu tidak bisa disimpan tanpa nomor
  nota atau "tanpa nota" beserta alasannya. Bawaan 0 = tidak wajib, jadi perilaku lama tidak berubah.
- Filter **Belum ada nota** di Jurnal, dan pengingat jumlahnya di Tutup Buku (tidak menghalangi).
- **Perlu migrasi** `20261218000000_receipt_required_from` (hanya menambah satu kolom). Jalankan
  `npx prisma migrate deploy` SEBELUM deploy; tanpa kolom ini seluruh aplikasi error. `engine.ts` tidak berubah.

## 17 Desember 2026: Cocokkan Saldo

- Menu baru **Cocokkan Saldo**: bandingkan Kas Tunai, Kas Bank, dan Kas Warung di aplikasi dengan uang sebenarnya,
  lalu simpan selisih dan penjelasannya. Tidak membuat jurnal.
- **Perlu migrasi** `20261217000000_cash_reconciliations` (hanya menambah satu tabel). Jalankan
  `npx prisma migrate deploy` SEBELUM deploy. `engine.ts` tidak berubah.

## 17 Desember 2026: alat yang dibeli sebelum tahun buku pertama

- Menu Aset Tetap menerima alat lama dengan tanggal beli aslinya. Saldo awal Peralatan dan Akumulasi Penyusutan terisi
  otomatis, dan penyusutan berjalan sejak Januari tahun buku pertama. Hanya selama belum ada bulan yang ditutup.
- CALK tidak lagi menyebut aset lama belum diinventarisasi bila sudah ada di daftar.
- `engine.ts` dan struktur database tidak berubah.

## 17 Desember 2026: tombol cepat di Jurnal

- Tombol **Pindah kas**, **Prive**, **Setoran modal**, dan **Bayar gaji** di menu Jurnal: cukup isi nominal dan pilih
  kasnya, akun debet/kredit diisi aplikasi. Hasilnya jurnal biasa yang bisa diubah atau dibatalkan.
- Bayar gaji bisa memotong bon karyawan: tersimpan sebagai dua jurnal sekaligus lewat `POST /api/journal/batch`
  (semua tersimpan atau tidak sama sekali). Nama karyawan hanya dicatat di jurnal potongan bon.
- `engine.ts` dan database tidak berubah.

## 17 Desember 2026: Ringkasan menampilkan angka sementara

- Halaman Ringkasan punya pilihan **Resmi** dan **Sementara** seperti menu Laporan. Bila belum ada bulan ditutup,
  langsung tampil angka s.d. hari ini bertanda SEMENTARA, bukan lagi "Belum ada bulan yang ditutup".
- Peringatan baru di semua laporan sementara: saldo awal kas dan bank masih Rp 0.
- `engine.ts` dan database tidak berubah.

## 16 Desember 2026: laporan sementara sebelum tutup buku

- Menu Laporan punya pilihan **Resmi** dan **Sementara**. Sementara = data s.d. tanggal yang dipilih di bulan yang belum
  ditutup, berlaku untuk ketujuh laporan dan paket ekspor. Bila belum ada bulan ditutup, langsung terbuka di Sementara.
- Selalu bertanda SEMENTARA (layar, isi dan nama file ekspor), dengan daftar hal yang belum lengkap di layar.
- `engine.ts` dan database tidak berubah; pemotongan data ada di `backend/src/engine/provisional.ts`.
  `check:patokan` punya skenario laporan sementara.

## 15 Desember 2026: login username + password

- PIN 6 digit diganti **username + password** untuk semua peran, mengikuti Parang-ops. Peran tetap Owner, Admin
  keuangan, Kasir, dengan hak akses yang sama. Akun tetap terpisah dari Parang-ops.
- Owner membuat akun di Pengguna & Riwayat dan mendapat password sementara (tampil sekali, bisa disalin); pemilik akun
  wajib menggantinya saat pertama masuk. Owner juga bisa mengubah nama/username/peran dan mereset password.
- Tombol **Ganti password** di header semua halaman. Ganti/reset password dan penonaktifan langsung mengeluarkan
  perangkat lain.
- Akun dikunci 15 menit setelah 5 kali salah; satu alamat internet dibatasi 20 kali salah per 15 menit.
- Reset data dikonfirmasi dengan password owner (sebelumnya PIN).
- Migrasi `20261215000000_username_password` (hanya menambah kolom) dan skrip `npm run akun`. Langkah pindah dari versi
  PIN ada di README.

## 15 Desember 2026: akun pendapatan bisa ditambah

- Sebelumnya akun baru dari dropdown jurnal selalu menjadi beban usaha 61xx, apa pun namanya ("Pendapatan
  Marchandise" tersimpan sebagai beban 6112). Kini owner memilih jenisnya: pendapatan usaha (41xx), beban usaha (61xx),
  pendapatan lain-lain (71xx), atau beban lain-lain (72xx). Jenis disorot otomatis dari nama ("Pendapatan…", "Biaya…").
  Form di Akun & Pengaturan sama, dan kodenya kini dibuat otomatis.
- Laba Rugi: tiap akun 41xx tambahan tampil sebagai baris sendiri dan ikut pendapatan kotor; 71xx dan 72xx tambahan
  ikut baris lain-lain. PBJT tidak terpengaruh (dasarnya omzet harian).
- Cadangan Excel: sheet LABA RUGI kini memuat akun tambahan. Sebelumnya akun 6112 dst. tidak terhitung di sheet itu.
- `check:patokan` dan `check:backup` punya skenario akun tambahan.

## 2 Desember 2026: cadangan Excel format laporan v2 di Reset data

- Reset data → langkah 2 punya dua pilihan: **Unduh cadangan Excel (.xlsx)** dan **Unduh cadangan JSON**. Tombol
  hapus aktif setelah salah satunya diunduh.
- Excel: seluruh data dalam format `KOPI_PARANG_LAPORAN_KEUANGAN_2026_v2.xlsx` (19 sheet, gaya, rumus, 4 grafik,
  validasi, komentar sama), satu file per tahun buku (`.zip` bila lebih dari satu), plus sheet LAMPIRAN JURNAL,
  LAMPIRAN BON, LAMPIRAN DATA LAIN untuk data yang tidak ada di v2. Endpoint `GET /api/reset/backup.xlsx` (owner).
- File diolah langsung di level XML (`backend/src/services/backupExcel/`) karena SheetJS membuang gaya dan ExcelJS
  membuang grafik. Baris bisa disisipkan otomatis (rumus, nama range, filter, validasi, conditional formatting,
  grafik, komentar ikut bergeser). Rumus ditulis tanpa nilai tersimpan dan dihitung ulang saat file dibuka.
- Perbaikan rumus v2 di cadangan: saldo awal 3101 Ekuitas (AKUN!H21) merujuk selnya sendiri (circular reference).
- `npm run check:backup`: data v2 → cadangan → dibaca ulang dengan pembaca `seed:legacy` → input sama dan angka
  patokan cocok; skenario 2028 (kabisat, >3.000 jurnal, >18 aset, >6 event, Parang-ops) menguji penyisipan baris.
  Diverifikasi juga sekali dengan mesin rumus terpisah (HyperFormula, tidak masuk repo): 16.287 sel rumus cadangan
  = file v2 asli (kecuali nomor bukti jurnal otomatis `AUTO-…` dan sel yang di v2 macet circular reference).
- Dependensi backend baru: `jszip`. `backend/vercel.json` menyertakan `templates/**`.

## 29 Oktober 2026 (malam): skrip migrasi membaca file Excel v2 langsung

- `backend/prisma/excelData.ts` membaca `KOPI_PARANG_LAPORAN_KEUANGAN_2026_v2.xlsx` langsung (kolom input saja):
  PENGATURAN (termasuk target & batas rasio), AKUN (+ pos laporan, keterangan, rincian saldo awal per pihak),
  OMZET HARIAN, JURNAL (hanya UMUM), ASET TETAP, PAJAK (omzet dilaporkan & SSPD), ANALISIS EVENT (keterangan).
  Menggantikan `legacyData.ts` (jembatan lewat `prototype/data.js`, dihapus).
- `seed:legacy` menerima path file (`npm run seed:legacy -- file.xlsx`), mencetak hal yang perlu dibereskan
  manual, dan **membatalkan seed** bila hasil hitung tidak sama dengan sheet MUTASI.
- `check:patokan` kini juga membaca Excel dan menguji 35 akun × 12 bulan terhadap sheet MUTASI: semua cocok.
- Mesin: jurnal otomatis dari Omzet Harian dibuat untuk semua bulan berdata (juga bulan berjalan), sama seperti
  sheet JURNAL Excel dan spesifikasi Logika 2. Penyusutan bulan berjalan tetap 0, estimasi PBJT hanya bulan
  yang sudah ditutup. Laporan resmi tidak berubah (dipotong di bulan tutup buku).
- Dibanding `data.js`, impor Excel lebih setia: sel compliment/bill owner yang kosong tetap kosong (bukan 0),
  spasi di keterangan jurnal tidak hilang, dan 81 tanggal tanpa data tidak ikut dibuat.
- `xlsx@0.18.5` ditambahkan sebagai devDependency backend (versi sama dengan frontend).

## 29 Oktober 2026 (malam): data Excel v2 yang belum terbawa

Prinsip: data/nilai dan rumus mengikuti Excel v2; hal yang menunggu keputusan owner (PPh, MDR, rekonsiliasi
bank, anggaran event, aset pra-2026) tidak diubah — aplikasi tetap berperilaku seperti Excel v2.

- Seed legacy: kolom "Pos Laporan" dan "Keterangan" untuk 35 akun (sheet AKUN), dan keterangan Event Maharia
  (sheet ANALISIS EVENT) ke `event_notes`.

## 29 Oktober 2026 (sore): CALK, paket laporan, keterangan event

- **CALK** (tab di Laporan): teks sheet CALK Excel v2 dengan angka terisi otomatis lewat `{placeholder}`
  (kas, piutang, aset tetap, PBJT kurang bayar, prive, event rugi terbesar; kalimat rekonsiliasi bank muncul
  bila saldo bank negatif). Owner bisa mengubah/menambah bagian dan kembali ke teks bawaan. Tabel baru
  `report_notes` (migrasi `20261029000000_report_notes`, RLS aktif). Endpoint `GET/PUT /api/reports/notes`.
- **Paket laporan** (tombol di header Laporan): satu PDF (halaman baru per laporan) atau satu Excel (sheet per
  laporan) berisi Laba Rugi, Neraca, Arus Kas, Perubahan Ekuitas, dan CALK. Baris judul/subtotal/total kini tebal di PDF.
- **Keterangan per event** di Analisis Event (tabel `event_notes`, riwayat tersimpan). Endpoint `PUT /api/events/:id/note`.

## 29 Oktober 2026: cek kesehatan, aset tetap, akun & saldo awal per pihak

- **Cek kesehatan data** ditambah dari sheet DASHBOARD Excel v2: daftar aset tetap = akun Peralatan & Akumulasi
  (merah bila beda), plus 3 peringatan kuning: hari omzet perlu cek, aset sebelum tahun buku belum diinventarisasi,
  estimasi PBJT kurang bayar. `check:patokan` ikut menguji peringatan (12 hari, Rp59.326.181 — sama dengan Excel).
- **Aset Tetap**: tombol "Jadwal per bulan" menampilkan penyusutan Jan–Des per aset (juga di ekspor), form ubah
  aset (bulan belum ditutup), dan peringatan bila harga < Rp1 juta (kebijakan di sheet ASET TETAP).
- **Akun & saldo awal** (halaman Akun & Pengaturan, owner): ubah nama (bila belum dipakai), keterangan, saldo awal,
  aktif/nonaktif; rincian saldo awal per pihak untuk piutang & utang, dengan cek jumlah = saldo awal; tambah akun
  beban usaha 61xx (dibatasi di server agar Laba Rugi & Neraca tetap lengkap).
- Endpoint baru: `GET /api/opening-details`, `PUT /api/accounts/:id/opening-details` (owner).
- Seed legacy: 6 rincian saldo awal per pihak dari sheet AKUN.

## 27 Oktober 2026: menu Analisis & pelengkap dari Excel v2

Keputusan: navigasi dan alur aplikasi tetap; dari Excel v2 diambil isi, rumus, dan sheet yang belum ada.

- **Menu Analisis** (owner/admin) dengan tab Rekap Omzet, Pajak (PBJT), dan Analisis Event, mengikuti isi sheet
  REKAP OMZET, PAJAK, dan ANALISIS EVENT. Rekap Omzet ikut menampilkan bulan berjalan (bertanda *), Pajak hanya
  bulan yang sudah ditutup. Semua bisa diekspor ke Excel/PDF.
- **Dashboard**: KPI Total kas (rincian tunai/bank), Food cost, dan Prime cost dengan batas dari Pengaturan, plus
  tabel rincian per bulan (pendapatan bersih, laba kotor, laba bersih, food cost, payroll, kas akhir).
- **Laba Rugi**: baris rasio Marketing & event (sheet LABA RUGI baris 51).
- `Statement` dipindah ke `components/reports/Statement.tsx` agar dipakai halaman Laporan dan Analisis.
- Seed legacy: omzet dilaporkan ke Bapenda Jan–Sep (sheet PAJAK kolom D) ikut diimpor ke `tax_filings`.
- Angka dicocokkan dengan Excel v2: omzet bersih per bulan, selisih tunai/EDC, PBJT kurang bayar 59.326.181,
  kas akhir per bulan, laba rugi per event. `check:patokan` tetap lolos.

## 21 Oktober 2026: tampilan disamakan dengan rancangan original

Keputusan owner: tampilan web app mengikuti `original/kopi-parang-keuangan-artifact.html`, bukan design system Parang-ops.

- `frontend/src/index.css` memakai CSS original apa adanya (nila + soga, Literata/IBM Plex, mode gelap otomatis),
  plus kelas tambahan untuk halaman yang tidak ada di prototipe (login, pengguna, ekspor, pager).
- Sidebar gelap dengan merek motif batik, lencana hari "perlu dicek" di menu Omzet Harian; header dengan chip
  "Tutup buku s.d." dan pengguna yang masuk. Semua halaman memakai markup original (KPI, kalender, form, tabel
  laporan `.t.rep`, wizard `.steps`, layar kasir `.kasir/.setor-row`).
- Login tetap PIN per pengguna (tidak ada tombol ganti peran seperti di prototipe).
- Backend: `/api/auth/me` ikut mengirim `fiscalYear` dan `closedMonth` untuk chip header (semua peran).
- `.agents/tech-stack-frontend.md` diperbarui.

## 21 Oktober 2026: login PIN, data dummy, database Supabase

- **Login PIN untuk semua peran** (sementara, seperti Parang-ops): pilih nama + PIN 6 digit. Login email +
  kata sandi + 2FA tetap ada di kode backend tapi belum dipakai UI. Owner tidak bisa dinonaktifkan/diturunkan
  jika tinggal satu. Halaman Pengguna: tambah pengguna, ganti PIN, nonaktifkan.
- **Seed dummy** (`npm run seed`): 191 jurnal, 288 hari omzet, 3 aset, 6 pihak, 3 event, bulan sebelum bulan berjalan
  ditutup; bulan berjalan sengaja belum rapi untuk demo kasir & Tutup Buku. Akun dummy: Owner 111111, Admin
  222222, Kasir 333333. Data diuji mesin hitung (4 cek kesehatan hijau, kas tidak negatif) sebelum ditulis.
  Seed data asli dipindah ke `npm run seed:legacy` (PIN acak).
- **Migrasi `enable_rls`**: RLS aktif di 16 tabel agar tidak terbuka lewat API publik Supabase.
- `.env` disederhanakan: cukup `DATABASE_URL`. `KPK_SESSION_SECRET` acak otomatis di dev (wajib di production).
- `tsconfig.json` backend: `moduleResolution` `node16` (menghilangkan peringatan deprecation TypeScript).
- Database Supabase di-setup: 2 migrasi diterapkan + seed dummy.

## 20 Oktober 2026 (sore): stack disamakan dengan Parang-ops

Prototipe HTML/JS dipindahkan ke stack yang sama dengan Parang-ops, sebagai project yang tetap terpisah.

### Backend baru (`backend/`) — Express + TypeScript + Prisma + PostgreSQL
- `prisma/schema.prisma` + migrasi awal: 16 tabel sesuai bagian Model data di spesifikasi (nominal BigInt,
  soft delete, audit log).
- Mesin hitung `src/engine/engine.ts`: port 1:1 dari `prototype/engine.js`. `npm run check:patokan` lolos
  semua angka patokan Excel v2 + skenario Parang-ops.
- API per modul dengan hak akses per peran di server: omzet harian (aturan per field untuk kasir),
  jurnal (nomor bukti otomatis, void owner), aset, pihak, event, akun, pengaturan, tutup buku
  (SSPD, 3 angka Parang-ops, tutup & buka kembali), 10 laporan, pengguna, audit log.
- Login: email + kata sandi + 2FA TOTP (owner/admin), nama + PIN 6 digit (kasir), kunci 15 menit setelah
  5 kali salah, cookie sesi `kpk_session`.
- `prisma/seed.ts`: impor data asli dari `prototype/data.js` (35 akun, 1.261 jurnal, 284 hari omzet,
  18 aset, SSPD Jan–Sep). Bon karyawan lama → pihak "Bon karyawan (data Excel)".
- Diuji end-to-end di PostgreSQL: laporan dari database cocok sampai rupiah dengan Excel.

### Frontend baru (`frontend/`) — React 18 + Vite + TypeScript + Tailwind
- Token desain sama dengan Parang-ops. Halaman: Login, Ringkasan, Omzet Harian (kalender), Omzet Hari Ini
  (kasir, HP), Jurnal, Laporan (Laba Rugi, Neraca, Arus Kas, Perubahan Ekuitas, Neraca Saldo, Buku Besar),
  Aset Tetap, Pihak, Tutup Buku, Akun & Pengaturan, Pengguna & Riwayat.
- Ekspor Excel/PDF dengan kop Kopi Parang di setiap laporan.

### Lain-lain
- Direktori `.agents/` baru: `business-logic.md`, `tech-stack-backend.md`, `tech-stack-frontend.md`.
- `README.md` dan `CLAUDE.md` diperbarui untuk stack baru. `prototype/` tetap disimpan sebagai acuan.

## 20 Oktober 2026 (siang): dipisahkan tegas dari Parang-ops

Keputusan owner: Kopi Parang Keuangan adalah aplikasi terpisah dari Parang-ops dan tidak terhubung ke Majoo.
Saran sebelumnya (membangun Keuangan sebagai modul di dalam Parang-ops) dibatalkan.

### Spesifikasi (`docs/SPESIFIKASI.md`)
- Bagian baru **Batas dengan Parang-ops**: siapa mencatat apa, 3 angka manual saat tutup buku, aturan anti-tabrakan
  (satu nota dua catatan, ejaan nama sama, pemisahan teknis, PIN terpisah, satu sumber per angka).
- Ringkasan: lingkup tegas tanpa koneksi ke Majoo maupun Parang-ops.
- Hak akses: PIN 6 digit untuk kasir, email + 2FA untuk owner/admin; baris baru untuk Pihak dan Tutup Buku.
- Modul baru: **Pihak** (karyawan & supplier) dan **Tutup Buku** (wizard).
- Model data: tabel baru `ops_monthly_figures`, `daily_staff_bons`; kolom baru `receipt_no`, `pin_hash`,
  `totp_secret`, toleransi cek di `settings`; `parties` tanpa ID bersama.
- Logika: jurnal otomatis ke-9 **penyesuaian persediaan** dari nilai stok Parang-ops; bagian 12 **Cek dengan
  Parang-ops** (selisih pembelian 5%, omzet 2%, tidak memblokir).
- Fase 4: "impor otomatis dari POS" dihapus; integrasi Majoo/Parang-ops tidak direncanakan.
- Pertanyaan terbuka: bon per karyawan sudah diputuskan; ditambah 3 pertanyaan baru.

### Prototipe
- Wizard Tutup Buku: langkah "Salin 3 angka dari Parang-ops", perbandingan selisih, jurnal penyesuaian
  persediaan di pratinjau, riwayat cek per bulan. Tutup buku hanya bisa jika nilai stok dan pembelian diisi.
- Layar PIN kasir (demo 123456).
- Jurnal: kolom nomor nota.
- Label omzet harian: "angka tutup kasir Majoo".

### Mesin hitung (`prototype/engine.js`)
- `st.ops[bulan]` → jurnal penyesuaian persediaan + `opsCheck`.
- Angka patokan Jan–Sep tidak berubah (diuji ulang di `scripts/check-patokan.js`).

### Skrip
- `check-patokan.js` sekarang juga menguji skenario tutup buku Oktober–November dengan angka Parang-ops.

## 20 Oktober 2026 (pagi): ekspor awal dari Claude
