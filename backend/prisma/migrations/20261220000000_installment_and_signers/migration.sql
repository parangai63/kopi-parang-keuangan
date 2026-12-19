-- Cicilan per pihak dan nama penanda tangan laporan: hanya MENAMBAH kolom; data yang ada tidak berubah.
-- AlterTable
ALTER TABLE "parties" ADD COLUMN     "monthly_installment" BIGINT;
-- AlterTable
ALTER TABLE "settings" ADD COLUMN     "prepared_by" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "approved_by" TEXT NOT NULL DEFAULT '';
