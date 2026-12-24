# Aturan Business Logic Kopi Parang Keuangan

Kopi Parang Keuangan adalah sistem **akuntansi** kedai Kopi Parang (Solo), pengganti file Excel
`KOPI_PARANG_LAPORAN_KEUANGAN_2026_v2.xlsx`. Fokusnya mencatat **uang**: omzet harian, setoran,
jurnal, aset tetap, pajak (PBJT), dan laporan keuangan. Agen AI yang mengerjakan fitur apa pun WAJIB
mematuhi aturan di file ini.

Sumber kebenaran: `docs/SPESIFIKASI.md`. Jika kode dan spesifikasi berbeda, ikuti spesifikasi (atau tanyakan
ke owner), lalu perbarui yang salah. Jika spesifikasi berbeda dengan rumus Excel v2, rumus Excel yang benar.

## 1. Pembagian tugas dengan Parang-ops

Parang-ops mencatat **barang** (stok, pembelian, repack, prep, resep, HPP per menu, absensi). Aplikasi ini
mencatat **uang**.

* **BOLEH** terhubung ke Parang-ops bila datanya dibutuhkan (keputusan 20 Des 2026): API, import, atau akses
  baca ke datanya. Database, akun, dan sesi tiap aplikasi tetap milik sendiri.
* **DILARANG**: API call ke Majoo atau import file Majoo.
* **DILARANG** menambah modul stok, resep, HPP per menu, atau absensi di sini. Sebaliknya, laba, kas, dan
  utang **hanya** dihitung di sini.
* Jembatan yang sudah ada: **3 angka bulanan** di wizard Tutup Buku (`ops_monthly_figures`): nilai stok akhir (wajib),
  total pembelian (wajib), total penjualan Majoo (opsional). Tombol **Ambil dari Parang-ops** hanya mengisi form; admin
  mengecek lalu menyimpan, jadi angka Parang-ops tidak pernah masuk pembukuan tanpa disimpan orang.
* Arah sebaliknya: Parang-ops membaca pendapatan bersih per rentang tanggal (`GET /api/integration/revenue`) untuk kartu
  Food Cost %. Baca saja; tidak ada data Parang-ops yang menulis ke sini.
* Kedua endpoint memakai kunci rahasia server-ke-server di header `X-Integration-Key` (`KPK_INTEGRATION_KEY`,
  `KPK_PARANG_OPS_KEY`), bukan login. Tanpa kunci, integrasi mati.
* Angka POS diambil dari **laporan tutup kasir Majoo** dan diketik kasir setiap hari.
* Nama karyawan & supplier di tabel `parties` berejaan **sama persis** dengan master Staff/Suppliers
  Parang-ops.
* Terpisah teknis: database, user database, subdomain, nama cookie sesi (`kpk_session`), variabel
  environment (`KPK_*`), port dev (API 4100, UI 5174), dan backup sendiri.

## 2. Alur data: input → mesin hitung → laporan

Data hanya masuk lewat modul input; **semua laporan dihitung server** dari data tersebut, tidak pernah
disimpan sebagai angka jadi.

| Modul input | Tabel | Siapa |
| --- | --- | --- |
| Omzet Harian | `daily_sales`, `daily_staff_bons` | Kasir (hari ini + setoran shift), admin/owner |
| Jurnal (1 debet + 1 kredit) | `journal_entries` + `journal_lines` | Admin, owner |
| Aset Tetap | `fixed_assets` | Admin, owner |
| Pihak, Event | `parties`, `events` | Admin, owner |
| Daftar Akun, Pengaturan | `accounts`, `settings` | Owner (admin lihat) |
| Tutup Buku (SSPD + angka Parang-ops) | `tax_filings`, `ops_monthly_figures`, `period_closings` | Admin input, owner tutup/buka |

Mesin hitung ada di `backend/src/engine/engine.ts` (fungsi murni `compute(input)`), terjemahan 1:1 dari
rumus Excel v2. Laporan: Laba Rugi, Neraca, Arus Kas (metode langsung), Perubahan Ekuitas, Neraca Saldo,
Buku Besar, Rekap Omzet, Analisis Event, Pajak PBJT, Dashboard.

### Jurnal otomatis tidak pernah diinput manual

Jurnal `OTOMATIS`/`PENYESUAIAN` (omzet bulanan, realisasi kas/EDC, bon karyawan per orang, compliment,
bill owner, penyusutan, estimasi PBJT kurang bayar, penyesuaian persediaan) **selalu dibuat ulang mesin**
dari `daily_sales`, aset, `tax_filings`, dan `ops_monthly_figures`. Yang dimuat ke mesin hanya jurnal `UMUM`
yang belum dibatalkan. Saat tutup buku, jurnal sistem bulan itu dibekukan ke `journal_entries`
(voucher `AUTO-<closingId>-NN`) sebagai arsip; saat bulan dibuka kembali, arsip itu di-void.

## 3. Angka patokan — wajib tetap cocok sampai rupiah

Tutup buku September 2026 (data asli Jan–Sep):

| Angka | Rp |
| --- | --- |
| Pendapatan bersih Jan–Sep | 795.505.902 |
| Laba kotor Jan–Sep | 456.926.368 |
| Laba (rugi) bersih Jan–Sep | −54.996.702 |
| Laba (rugi) bersih Januari | −51.148.041 |
| Total aset / liabilitas / ekuitas 30 Sep | 101.739.014 / 74.619.781 / 27.119.233 |
| Kas tunai / bank / warung 30 Sep | 51.913.400 / −2.739.792 / 4.108.000 |
| Akumulasi penyusutan 30 Sep | 2.564.119 |
| Omzet bersih per hari buka | 3.179.317 |

Setiap perubahan di `backend/src/engine/` WAJIB diikuti `cd backend && npm run check:patokan` sampai
keluar "Semua angka cocok". Selisih 1 rupiah pun harus dicari penyebabnya (biasanya pembulatan).
5 cek kesehatan (neraca seimbang, neraca saldo seimbang, kas arus kas = kas neraca, ekuitas perubahan =
ekuitas neraca, daftar aset tetap = akun Peralatan & Akumulasi) harus selalu hijau. Cek ber-`level: "warn"`
(hari omzet perlu cek, aset pra-tahun buku belum diinventarisasi, estimasi PBJT kurang bayar) adalah peringatan
seperti di sheet DASHBOARD Excel v2, bukan kesalahan hitung.

Akun baru dari UI dibatasi 4 jenis, ditentukan awalan kodenya: 41xx pendapatan usaha (baris sendiri, ikut pendapatan
kotor), 61xx beban usaha (baris sendiri), 71xx pendapatan lain-lain, 72xx beban lain-lain. Jenis lain (aset, utang,
HPP) ditolak server: Neraca dan HPP menyusun pos dari akun bernama tertentu (`ACC` di engine.ts), jadi akun itu akan
hilang dari laporan. Penjualan merchandise = 41xx dan tidak ikut dasar PBJT (dasar PBJT = omzet harian saja).
Daftar jenis ada di `masterDataService.ts` dan `frontend/src/utils/options.ts`; keduanya harus sama.

## 4. Constraint data & proteksi sistem

* **Nominal = integer Rupiah** (`BigInt` di database, `number` di JSON/mesin). Tidak pernah float/Decimal
  untuk uang. Rasio/tarif (PBJT 10%, batas food cost, toleransi) boleh `Decimal`.
* **NULL ≠ 0** di omzet harian: kosong = belum direalisasi. Jangan ubah NULL jadi 0.
* **Bulan yang ditutup terkunci** (`month <= settings.closedMonth`): tidak boleh ada tambah/ubah/batal
  data bertanggal di bulan itu → HTTP 423. Hanya owner yang bisa membuka kembali, dan itu tercatat.
* `closedMonth` hanya berubah lewat wizard Tutup Buku / buka kembali — tidak lewat PUT `/settings`.
* **Antar tahun buku** (spesifikasi Logika 13): saldo awal tahun ke-2 dst. = saldo akhir Desember tahun lalu,
  dihitung, tidak disimpan. Bulan di tahun Y baru bisa ditutup setelah Desember Y−1 ditutup; bulan Y−1 tidak bisa
  dibuka kembali selama tahun Y punya bulan ditutup. Tahun baru dibuat owner lewat `POST /closing/new-year`.
* **Soft delete saja** (`voided_at`) untuk jurnal & aset. Tidak ada hard delete data transaksi.
  Satu-satunya pengecualian: **Reset data** (Pengaturan, khusus owner; `resetService.ts`) yang mengosongkan semua
  data transaksi, dengan pratinjau, cadangan JSON, konfirmasi RESET + password owner, dan audit log tetap utuh.
  Bisa dimatikan dengan `KPK_ALLOW_RESET=0`.
* Akun yang sudah dipakai tidak boleh dihapus, diganti kelompok, saldo normal, atau namanya — hanya
  dinonaktifkan (mesin merujuk akun inti berdasarkan nama, lihat `ACC` di `engine.ts`).
* Validasi jurnal: akun debet & kredit wajib dan tidak sama, nominal > 0, tanggal di tahun buku aktif
  dan bulan belum ditutup, keterangan wajib, pihak wajib bila menyentuh akun utang/piutang (kecuali Utang PBJT).
  Peringatan yang tidak memblokir (`POST /journal/precheck`): tanggal setelah hari ini, kas menjadi minus, pelunasan
  melebihi sisa utang/piutang pihak.
* Satu tanggal = satu baris `daily_sales`. Kasir tidak bisa mengubah tanggal yang sudah diverifikasi admin.
* **Jejak audit**: setiap tambah, ubah, batal, verifikasi, tutup, dan buka kembali menulis `audit_logs`
  (before/after). Tidak ada endpoint untuk menghapus audit log.
* Cek dengan Parang-ops (selisih pembelian > 5%, omzet > 2%) **tidak memblokir** tutup buku — hanya ditandai.
* Tarif dan gaji per karyawan (menu Gaji, spesifikasi Logika 20) **hanya untuk owner**. Jangan tampilkan nominal per orang di jurnal,
  laporan, atau endpoint yang bisa dibuka admin.

## 5. Hak akses (dicek di server, bukan hanya disembunyikan di UI)

| Modul | Owner | Admin | Kasir |
| --- | --- | --- | --- |
| Omzet harian | lihat, ubah | input, ubah, verifikasi | hari ini + setoran shift sendiri |
| Jurnal | input, ubah, **batal** | input, ubah | — |
| Aset tetap | input, ubah, batal | input, ubah | — |
| Pihak & event | ubah | input, ubah | — |
| Akun & pengaturan | ubah | lihat | — |
| Tutup buku | input, **tutup, buka kembali** | input SSPD & angka Parang-ops | — |
| Laporan & dashboard | lihat, ekspor | lihat, ekspor | — |
| Pengguna & audit log | kelola | — | — |

Login: semua peran memakai **username + password**. Akun dibuat owner dengan password sementara yang wajib
diganti saat pertama masuk (server menolak data sampai diganti). Akun dikunci 15 menit setelah 5 kali salah; satu
alamat internet dibatasi 20 kali salah per 15 menit. Ganti/reset password dan penonaktifan langsung mengakhiri sesi
lama (`users.token_version`). Sesi berakhir setelah 12 jam tidak aktif (kasir 8 jam). Owner yang lupa password
dipulihkan developer lewat `npm run akun -- reset <username>`.
