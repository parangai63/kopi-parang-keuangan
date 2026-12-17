-- Nota wajib: hanya MENAMBAH satu kolom pengaturan; 0 = tidak wajib, jadi perilaku aplikasi tidak berubah.
-- AlterTable
ALTER TABLE "settings" ADD COLUMN     "receipt_required_from" BIGINT NOT NULL DEFAULT 0;
