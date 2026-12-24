// Tipe data dari API backend Kopi Parang Keuangan. Nominal = integer Rupiah (number).

export type Role = "OWNER" | "ADMIN" | "KASIR";
export type DayStatus = "" | "Belum direalisasi" | "EDC belum settle" | "Cek selisih tunai" | "OK";
export type JournalKind = "UMUM" | "OTOMATIS" | "PENYESUAIAN";
export type PartyType = "KARYAWAN" | "SUPPLIER" | "PEMBERI_PINJAMAN" | "OWNER" | "LAINNYA";

export interface Me {
  id: number;
  name: string;
  username: string | null;
  role: Role;
  /** masih memakai password sementara: wajib diganti sebelum membuka aplikasi */
  mustChangePassword: boolean;
  /** tahun buku aktif & bulan terakhir yang ditutup (0 = belum ada), untuk chip di header */
  fiscalYear: number;
  closedMonth: number;
  /** tahun buku terbaru (tujuan input harian); fiscalYear bisa lebih kecil bila tahun lama dipilih */
  latestYear: number;
  /** semua tahun buku, urut naik */
  fiscalYears: { year: number; closedMonth: number }[];
}

export interface Settings {
  fiscalYear: number;
  businessName: string;
  closedMonth: number;
  pbjtRate: number;
  priceIncludesTax: boolean;
  accruePbjt: boolean;
  revenueTarget: number;
  foodCostLimit: number;
  payrollLimit: number;
  occupancyLimit: number;
  primeCostLimit: number;
  netMarginTarget: number;
  cashDiffThreshold: number;
  /** nota wajib untuk pengeluaran mulai nominal ini; 0 = tidak wajib */
  receiptRequiredFrom: number;
  /** nama di kolom tanda tangan laporan; kosong = titik-titik */
  preparedBy: string;
  approvedBy: string;
  /** sewa otomatis: harga per tahun (0 = tidak aktif), bulan mulai (0 = tidak aktif), tanggal jatuh tempo, pemilik tempat */
  rentAnnual: number;
  rentStartMonth: number;
  rentDueDay: number;
  rentPartyId: number | null;
  opsPurchaseTolerancePct: number;
  opsSalesTolerancePct: number;
}

export interface Account {
  id: number;
  code: string;
  name: string;
  group: "ASET" | "LIABILITAS" | "EKUITAS" | "PENDAPATAN" | "BEBAN";
  reportLine: string | null;
  normalSide: "D" | "K";
  cashCategory: string;
  cashFlowLine: string | null;
  openingBalance: number;
  /** false = tahun buku kedua dst.: saldo awal dihitung dari saldo akhir tahun sebelumnya */
  openingEditable?: boolean;
  description: string | null;
  isActive: boolean;
  isUsed: boolean;
  /** akun tambahan (4103, 6112, 7102, 7202 dst.) yang boleh dihapus dari dropdown; akun bawaan tidak */
  isCustom?: boolean;
}

/** Rincian saldo awal 1 Januari per pihak (piutang/utang). */
export interface OpeningDetail {
  id: number;
  accountId: number;
  partyId: number;
  partyName: string;
  amount: number;
}

export interface Party {
  id: number;
  name: string;
  type: PartyType;
  isActive: boolean;
  /** cicilan pokok pinjaman per bulan; null = tidak dicicil */
  monthlyInstallment: number | null;
}

export interface EventItem {
  id: number;
  name: string;
  startDate: string | null;
  notes: string | null;
}

export interface DayCalc {
  staffBon: number;
  totalPos: number;
  totalRealized: number;
  cashDiff: number;
  edcDiff: number;
  unexplainedCash: number;
  diffCost: number;
  netRevenue: number;
  status: DayStatus;
  avgTicket: number | null;
  /** tanggal per shift: hitungan shift 1 dan 2 */
  shifts?: DayCalc[];
}

export interface DayBon {
  partyId: number;
  party: string;
  amount: number;
}

export interface DailyDay {
  date: string;
  cashPos: number | null;
  edcPos: number | null;
  cashShift1: number | null;
  cashShift2: number | null;
  edcSettled: number | null;
  compliment: number | null;
  ownerBill: number | null;
  itemsSold: number | null;
  transactions: number | null;
  /** bon tanggal gabungan (shift 0); tanggal per shift: bon ada di shifts[].bons */
  bons: DayBon[];
  /** kosong = belum diisi, gabungan = data lama satu angka per hari, shift = diisi per shift */
  mode: "kosong" | "gabungan" | "shift";
  /** selalu 2 baris (shift 1 dan 2); kosong untuk tanggal gabungan */
  shifts: DailyShift[];
  verifiedAt: string | null;
  calc: DayCalc;
}

export interface DailyShift {
  shift: 1 | 2;
  cashPos: number | null;
  edcPos: number | null;
  cashDeposit: number | null;
  edcSettled: number | null;
  compliment: number | null;
  ownerBill: number | null;
  itemsSold: number | null;
  transactions: number | null;
  bons: DayBon[];
  calc: DayCalc | null;
}

export interface DailyMonth {
  year: number;
  month: number;
  locked: boolean;
  cashDiffThreshold: number;
  days: DailyDay[];
  summary: {
    totalPos: number;
    netRevenue: number;
    openDays: number;
    notOkDays: number;
    transactions: number;
    avgPerDay: number | null;
    targetAchievement: number | null;
  };
}

export interface KasirOverview {
  today: DailyDay;
  pendingDeposits: DailyDay[];
}

export interface LedgerEntry {
  id?: number;
  voucherNo: string;
  date: string;
  month: number;
  year: number;
  debit: string;
  credit: string;
  amount: number;
  description: string;
  event: string;
  party: string;
  receiptNo: string;
  kind: JournalKind;
  /** "fixed_asset" = jurnal pembelian dari menu Aset Tetap: diubah/dibatalkan lewat asetnya */
  sourceType?: string;
  isInventoryAdjustment?: boolean;
}

export interface JournalPage {
  total: number;
  totalAmount: number;
  page: number;
  pageSize: number;
  receiptRequiredFrom: number;
  /** tombol cepat "Bayar sewa"; null = sewa otomatis tidak aktif */
  rent?: { monthly: number; partyId: number } | null;
  rows: (LedgerEntry & { missingReceipt: boolean; hasPhoto?: boolean })[];
}

export interface ProfitLoss {
  cafeRevenue: number;
  nonCafeRevenue: number;
  /** pendapatan usaha tambahan (41xx) per nama akun; sudah termasuk di grossRevenue */
  extraRevenue: Record<string, number>;
  grossRevenue: number;
  restaurantTax: number;
  netRevenue: number;
  rawMaterial: number;
  serving: number;
  cogs: number;
  grossProfit: number;
  opex: Record<string, number>;
  totalOpex: number;
  operatingProfit: number;
  ebitda: number;
  otherIncome: number;
  otherExpense: number;
  otherNet: number;
  netProfit: number;
}

export interface Limits {
  foodCost: number;
  payroll: number;
  occupancy: number;
  primeCost: number;
  netMargin: number;
}

export interface HealthCheck {
  label: string;
  ok: boolean;
  diff: number;
  /** "warn" = peringatan (⚠), bukan kesalahan hitung */
  level?: "warn";
  note?: string;
}

export interface EventResult {
  name: string;
  firstDate: string;
  revenue: number;
  cost: number;
  profit: number;
  costPerRevenue: number | null;
  count: number;
  /** hanya di /reports/events */
  id?: number | null;
  note?: string;
}

/** CALK: bagian teks + hasil isian placeholder. */
export interface NoteSection {
  title: string;
  body: string;
}

/** Ada hanya di laporan SEMENTARA (`?asOf=`): bulan sesudah officialClosedMonth belum ditutup. */
export interface Provisional {
  asOf: string;
  officialClosedMonth: number;
  notes: string[];
  /** gaji, sewa, atau nilai stok akhir sebuah bulan belum ada: laba belum bisa dinilai */
  incomplete?: boolean;
}

export interface NotesReport {
  year: number;
  closedMonth: number;
  provisional?: Provisional | null;
  isDefault: boolean;
  variables: { key: string; label: string; value: string }[];
  sections: (NoteSection & { rendered: string })[];
}

export interface Dashboard {
  year: number;
  closedMonth: number;
  provisional?: Provisional | null;
  total: ProfitLoss;
  monthly: { month: number; netRevenue: number; grossProfit: number; netProfit: number; cogs: number; payroll: number; cashClosing: number }[];
  cash: { onHand: number; bank: number; petty: number };
  netRevenuePerOpenDay: number;
  avgTicket: number;
  limits: Limits;
  costStructure: { label: string; amount: number; limit: number | null }[];
  checks: HealthCheck[];
  events: EventResult[];
  running: { month: number; openDays: number; notOkDays: number } | null;
}

/** Rekap omzet per bulan (sheet REKAP OMZET), termasuk bulan berjalan. */
export interface SalesRecapMonth {
  month: number;
  totalPos: number;
  cashPos: number;
  edcPos: number;
  realized: number;
  cashDiff: number;
  staffBon: number;
  compliment: number;
  ownerBill: number;
  unexplainedCash: number;
  edcDiff: number;
  netRevenue: number;
  openDays: number;
  transactions: number;
  itemsSold: number;
  notOkDays: number;
  avgPerDay: number | null;
  avgTicket: number | null;
  targetAchievement: number | null;
  growth: number | null;
}

export interface SalesRecapReport {
  year: number;
  closedMonth: number;
  target: number;
  months: SalesRecapMonth[];
}

/** Rekonsiliasi PBJT per bulan (sheet PAJAK). */
export interface TaxMonth {
  month: number;
  recordedRevenue: number;
  dpp: number;
  pbjtDue: number;
  pbjtPaid: number | null;
  underpaid: number;
  reportedRevenue: number | null;
  reportedPct: number | null;
  revenueGap: number | null;
  paidPerJournal: number;
  matchesJournal: boolean;
}

export interface TaxReport {
  year: number;
  closedMonth: number;
  months: TaxMonth[];
}

export interface ProfitLossReport {
  year: number;
  closedMonth: number;
  provisional?: Provisional | null;
  opexAccounts: { code: string; name: string }[];
  extraRevenueAccounts: { code: string; name: string }[];
  months: (ProfitLoss & { month: number })[];
  total: ProfitLoss;
  limits: Limits;
}

export interface BalanceSheet {
  cashOnHand: number;
  cashInBank: number;
  pettyCash: number;
  receivables: number;
  otherReceivables: number;
  inventory: number;
  supplies: number;
  prepaid: number;
  currentAssets: number;
  longTermReceivables: number;
  equipment: number;
  accumulatedDepreciation: number;
  nonCurrentAssets: number;
  totalAssets: number;
  accountsPayable: number;
  taxPayable: number;
  otherPayables: number;
  longTermDue: number;
  currentLiabilities: number;
  longTermPayables: number;
  totalLiabilities: number;
  ownerCapital: number;
  prive: number;
  currentYearProfit: number;
  totalEquity: number;
  totalLiabilitiesEquity: number;
  balanceCheck: number;
}

export interface BalanceSheetReport {
  year: number;
  closedMonth: number;
  provisional?: Provisional | null;
  opening: BalanceSheet;
  closing: BalanceSheet;
  /** pinjaman jangka panjang yang cicilan/jatuh temponya belum diisi */
  unknownMaturity: { party: string; amount: number }[];
}

export interface CashFlowReport {
  year: number;
  closedMonth: number;
  provisional?: Provisional | null;
  lines: Record<string, number[]>;
  months: { month: number; operating: number; investing: number; financing: number; netChange: number; opening: number; closing: number }[];
}

export interface EquityReport {
  year: number;
  closedMonth: number;
  provisional?: Provisional | null;
  months: { month: number; opening: number; capitalContribution: number; netProfit: number; prive: number; closing: number }[];
}

export interface TrialBalanceRow {
  code: string;
  name: string;
  group: string;
  normal: "D" | "K";
  signedOpening: number;
  debitMutation: number;
  creditMutation: number;
  closing: number;
  debitBalance: number;
  creditBalance: number;
}

export interface GeneralLedgerReport {
  year: number;
  closedMonth: number;
  provisional?: Provisional | null;
  account: { code: string; name: string; normal: "D" | "K" };
  openingBalance: number;
  lines: { date: string; voucherNo: string; kind: JournalKind; description: string; counterAccount: string; debit: number; credit: number; balance: number }[];
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
}

export interface AssetSchedule {
  id?: number;
  name: string;
  acquiredOn: string;
  cost: number;
  usefulLifeYears: number;
  perMonth: number;
  depreciationStart: string;
  /** penyusutan per bulan, indeks 1–12 (indeks 0 tidak dipakai) */
  schedule: number[];
  /** akumulasi s.d. 31 Desember tahun sebelumnya (aset yang terbawa dari tahun buku lalu) */
  priorAccumulated: number;
  /** akumulasi s.d. bulan tutup buku, termasuk priorAccumulated */
  accumulated: number;
  bookValue: number;
  /** jurnal pembelian yang dibuat dari form aset (K6); null = tidak ada (dijurnal manual atau alat lama) */
  purchase?: AssetPurchase | null;
}

/** Saldo kas menurut aplikasi pada satu tanggal (backend/src/engine/cashBalance.ts). */
export interface CashBalance {
  opening: number;
  fromSales: number;
  journalIn: number;
  journalOut: number;
  balance: number;
  lastDaySales: number;
  pendingSales: number;
}

export interface ReconciliationRow {
  id: number;
  accountId: number;
  accountName: string;
  date: string;
  bookBalance: number;
  actualBalance: number;
  difference: number;
  note: string | null;
  createdBy: string;
  currentBookBalance: number;
}

export interface ReconciliationPageData {
  date: string;
  accounts: { id: number; name: string; book: CashBalance; lastDate: string | null }[];
  history: ReconciliationRow[];
}

export interface PartyBalanceRow {
  account: string;
  kind: "UTANG" | "PIUTANG";
  /** "" = pihak belum dipilih */
  party: string;
  /** negatif = lebih bayar */
  balance: number;
  items: { date: string | null; voucherNo: string; description: string; dueDate: string | null; amount: number; remaining: number }[];
  nextDue: string | null;
  daysLeft: number | null;
  overdue: number;
}

export interface PartyBalanceData {
  date: string;
  totals: { payable: number; receivable: number };
  rows: PartyBalanceRow[];
}

export interface AssetPurchase {
  id: number;
  voucherNo: string;
  creditAccountId: number | null;
  partyId: number | null;
  receiptNo: string;
  dueDate: string | null;
}

export interface AssetList {
  closedMonth: number;
  year: number;
  /** tahun buku pertama; aset yang dibeli sebelumnya masuk lewat saldo awal */
  firstYear: number;
  assets: AssetSchedule[];
  totals: { cost: number; accumulated: number; bookValue: number };
  ledgerCheck: { equipmentBalance: number; accumulatedBalance: number };
}

export interface OpsCheckMonth {
  month: number;
  stockValue: number | null;
  purchasesTotal: number | null;
  salesTotal: number | null;
  financePurchases: number;
  recordedRevenue: number;
  purchaseDiff: number | null;
  salesDiff: number | null;
  purchaseFlag: boolean;
  salesFlag: boolean;
}

/** Angka Parang-ops untuk Tutup Buku. Null = jangan dipakai, alasannya di notes. */
export interface OpsFiguresFromParangOps {
  month: number;
  stockValue: number | null;
  purchasesTotal: number | null;
  salesTotal: number | null;
  purchaseCount: number;
  notes: string[];
}

export interface ClosingPreview {
  year: number;
  closedMonth: number;
  nextMonth: number | null;
  lastDate?: string;
  notOkDays?: { date: string; status: DayStatus }[];
  missingReceipts?: { count: number; amount: number };
  opsFigures?: { stockValue: number | null; purchasesTotal: number | null; salesTotal: number | null; note: string | null } | null;
  taxFiling?: { reportedRevenue: number | null; pbjtPaid: number | null; sspdNo: string | null; filedOn: string | null } | null;
  opsCheck?: OpsCheckMonth;
  autoJournal?: LedgerEntry[];
  checks?: HealthCheck[];
  tolerances?: { purchase: number; sales: number };
  history: OpsCheckMonth[];
  years: ClosingYears;
}

export interface ClosingYears {
  /** tahun sebelumnya belum ditutup s.d. Desember → bulan tahun ini belum boleh ditutup */
  previousYearOpen: { year: number; closedMonth: number } | null;
  /** closedMonth tahun berikutnya (null = belum dibuat) → > 0 berarti bulan tahun ini tidak bisa dibuka kembali */
  nextYearClosedMonth: number | null;
  /** hanya saat melihat tahun buku terbaru */
  newYear: { latestYear: number; nextYear: number; canStart: boolean; reason: string | null; latestClosedMonth: number } | null;
}

export interface UserRow {
  id: number;
  name: string;
  /** kosong = akun lama (PIN) yang belum disiapkan */
  username: string | null;
  role: Role;
  isActive: boolean;
  hasPassword: boolean;
  mustChangePassword: boolean;
  locked: boolean;
  lastLoginAt: string | null;
}

export interface AuditRow {
  id: number;
  at: string;
  user: string | null;
  tableName: string;
  recordId: string;
  action: string;
  before: unknown;
  after: unknown;
}

// ---------- gaji (payrollService) ----------
export interface PayrollRules { lateMode: "NONE" | "PER_EVENT" | "PER_MINUTE"; lateAmount: number; sickPaid: boolean; halfDayMeal: boolean }
export interface PayrollSetup {
  rules: PayrollRules;
  staff: { partyId: number; name: string; position: string; dailyRate: number | null; mealPerDay: number; overtimePerHour: number }[];
}
export interface PayrollAttendance {
  fullDays: number; halfDays: number; sickDays: number; leaveDays: number; lateCount: number; lateMinutes: number; overtimeHours: number;
  bonus: number; bonCut: number;
}
export interface PayrollAmounts { base: number; meal: number; overtime: number; bonus: number; lateCut: number; gross: number; bonCut: number; net: number }
export interface PayrollDetail {
  id: number; year: number; month: number; status: "DRAFT" | "APPROVED";
  startDate: string; endDate: string; payDate: string; cashAccountId: number | null; days: number;
  rules: PayrollRules;
  rows: {
    partyId: number; name: string; position: string; hasRate: boolean; note: string; bonBalance: number;
    rates: { dailyRate: number; mealPerDay: number; overtimePerHour: number }; attendance: PayrollAttendance; amounts: PayrollAmounts;
  }[];
  totals: PayrollAmounts;
  /** harus dibetulkan sebelum disetujui */
  problems: string[];
  /** boleh disetujui, tetapi perlu diperiksa */
  warnings: string[];
  vouchers: string[];
}
