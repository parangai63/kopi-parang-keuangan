-- Foto nota: hanya MENAMBAH satu tabel baru; tabel dan data yang ada tidak berubah.
-- CreateTable
CREATE TABLE "journal_receipts" (
    "entry_id" INTEGER NOT NULL,
    "image" TEXT NOT NULL,
    "updated_by" INTEGER,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "journal_receipts_pkey" PRIMARY KEY ("entry_id")
);

-- AddForeignKey
ALTER TABLE "journal_receipts" ADD CONSTRAINT "journal_receipts_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;
