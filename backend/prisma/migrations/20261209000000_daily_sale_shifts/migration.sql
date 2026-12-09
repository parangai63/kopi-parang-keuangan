-- Omzet harian per shift: tiap shift punya angka tutup kasir, setoran, settlement, penjelasan selisih,
-- dan bon sendiri. Tanggal lama (tanpa baris di daily_sale_shifts) tetap "gabungan" di kolom daily_sales.

-- CreateTable
CREATE TABLE "daily_sale_shifts" (
    "id" SERIAL NOT NULL,
    "daily_sale_id" INTEGER NOT NULL,
    "shift" INTEGER NOT NULL,
    "cash_pos" BIGINT,
    "edc_pos" BIGINT,
    "cash_deposit" BIGINT,
    "edc_settled" BIGINT,
    "compliment" BIGINT,
    "owner_bill" BIGINT,
    "items_sold" INTEGER,
    "transactions" INTEGER,

    CONSTRAINT "daily_sale_shifts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "daily_sale_shifts_shift_check" CHECK ("shift" IN (1, 2))
);

-- CreateIndex
CREATE UNIQUE INDEX "daily_sale_shifts_daily_sale_id_shift_key" ON "daily_sale_shifts"("daily_sale_id", "shift");

-- AddForeignKey
ALTER TABLE "daily_sale_shifts" ADD CONSTRAINT "daily_sale_shifts_daily_sale_id_fkey" FOREIGN KEY ("daily_sale_id") REFERENCES "daily_sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Bon karyawan per shift (0 = gabungan, semua data lama)
ALTER TABLE "daily_staff_bons" ADD COLUMN "shift" INTEGER NOT NULL DEFAULT 0;
DROP INDEX "daily_staff_bons_daily_sale_id_party_id_key";
CREATE UNIQUE INDEX "daily_staff_bons_daily_sale_id_shift_party_id_key" ON "daily_staff_bons"("daily_sale_id", "shift", "party_id");

-- Sama seperti tabel lain: tutup akses lewat API publik Supabase (lihat 20261021000000_enable_rls).
ALTER TABLE "daily_sale_shifts" ENABLE ROW LEVEL SECURITY;
