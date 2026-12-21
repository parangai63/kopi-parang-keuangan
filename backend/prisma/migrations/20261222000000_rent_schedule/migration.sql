-- Sewa otomatis: hanya MENAMBAH kolom pengaturan dengan nilai awal nonaktif; data yang ada tidak berubah.
-- AlterTable
ALTER TABLE "settings" ADD COLUMN     "rent_annual" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "rent_due_day" INTEGER NOT NULL DEFAULT 5,
ADD COLUMN     "rent_party_id" INTEGER,
ADD COLUMN     "rent_start_month" INTEGER NOT NULL DEFAULT 0;
