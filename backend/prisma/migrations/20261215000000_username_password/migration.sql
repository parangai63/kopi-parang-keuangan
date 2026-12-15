-- Login username + password untuk semua peran, menggantikan PIN.
-- Hanya MENAMBAH kolom: pengguna, peran, dan riwayat tetap. Akun lama belum punya username/password;
-- siapkan dengan `npm run akun -- siapkan` setelah migrasi ini.
-- Kolom pin_hash sengaja belum dihapus supaya versi aplikasi lama tetap jalan sampai deploy selesai.
ALTER TABLE "users" ADD COLUMN "username" TEXT;
ALTER TABLE "users" ADD COLUMN "must_change_password" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "users" ADD COLUMN "token_version" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "users" ADD COLUMN "last_login_at" TIMESTAMP(3);

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");
