-- Cocokkan Saldo: hanya MENAMBAH satu tabel baru; data yang ada tidak berubah.
-- CreateTable
CREATE TABLE "cash_reconciliations" (
    "id" SERIAL NOT NULL,
    "account_id" INTEGER NOT NULL,
    "date" DATE NOT NULL,
    "book_balance" BIGINT NOT NULL,
    "actual_balance" BIGINT NOT NULL,
    "note" TEXT,
    "created_by" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voided_at" TIMESTAMP(3),
    "voided_by" INTEGER,

    CONSTRAINT "cash_reconciliations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cash_reconciliations_date_idx" ON "cash_reconciliations"("date");

-- AddForeignKey
ALTER TABLE "cash_reconciliations" ADD CONSTRAINT "cash_reconciliations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Sama seperti tabel lain: tutup akses lewat API publik Supabase (lihat 20261021000000_enable_rls).
ALTER TABLE "cash_reconciliations" ENABLE ROW LEVEL SECURITY;
