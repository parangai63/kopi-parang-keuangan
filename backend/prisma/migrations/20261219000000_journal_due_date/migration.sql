-- Jatuh tempo utang/piutang: hanya MENAMBAH satu kolom yang boleh kosong; data yang ada tidak berubah.
-- AlterTable
ALTER TABLE "journal_entries" ADD COLUMN     "due_date" DATE;
