-- Gaji karyawan: hanya MENAMBAH tabel baru; data yang ada tidak berubah.
-- CreateTable
CREATE TABLE "payroll_rules" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "late_mode" TEXT NOT NULL DEFAULT 'NONE',
    "late_amount" BIGINT NOT NULL DEFAULT 0,
    "sick_paid" BOOLEAN NOT NULL DEFAULT false,
    "half_day_meal" BOOLEAN NOT NULL DEFAULT true,
    "updated_by" INTEGER,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_rates" (
    "party_id" INTEGER NOT NULL,
    "position" TEXT NOT NULL DEFAULT '',
    "daily_rate" BIGINT NOT NULL,
    "meal_per_day" BIGINT NOT NULL DEFAULT 0,
    "overtime_per_hour" BIGINT NOT NULL DEFAULT 0,
    "updated_by" INTEGER,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payroll_rates_pkey" PRIMARY KEY ("party_id")
);

-- CreateTable
CREATE TABLE "payrolls" (
    "id" SERIAL NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "pay_date" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "cash_account_id" INTEGER,
    "snapshot" JSONB,
    "approved_by" INTEGER,
    "approved_at" TIMESTAMP(3),
    "created_by" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payrolls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_lines" (
    "id" SERIAL NOT NULL,
    "payroll_id" INTEGER NOT NULL,
    "party_id" INTEGER NOT NULL,
    "full_days" INTEGER NOT NULL DEFAULT 0,
    "half_days" INTEGER NOT NULL DEFAULT 0,
    "sick_days" INTEGER NOT NULL DEFAULT 0,
    "leave_days" INTEGER NOT NULL DEFAULT 0,
    "late_count" INTEGER NOT NULL DEFAULT 0,
    "late_minutes" INTEGER NOT NULL DEFAULT 0,
    "overtime_hours" DECIMAL(6,2) NOT NULL DEFAULT 0,
    "bonus" BIGINT NOT NULL DEFAULT 0,
    "bon_cut" BIGINT NOT NULL DEFAULT 0,
    "note" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "payroll_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payrolls_year_month_key" ON "payrolls"("year", "month");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_lines_payroll_id_party_id_key" ON "payroll_lines"("payroll_id", "party_id");

-- AddForeignKey
ALTER TABLE "payroll_rates" ADD CONSTRAINT "payroll_rates_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_payroll_id_fkey" FOREIGN KEY ("payroll_id") REFERENCES "payrolls"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_lines" ADD CONSTRAINT "payroll_lines_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Sama dengan tabel lain: RLS aktif tanpa policy, supaya data gaji tidak bisa dibaca lewat API publik Supabase.
ALTER TABLE "payroll_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payroll_rates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payrolls" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "payroll_lines" ENABLE ROW LEVEL SECURITY;
