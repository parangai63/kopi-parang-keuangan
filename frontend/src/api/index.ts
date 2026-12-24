// Endpoint per modul. Satu file karena tiap modul hanya beberapa baris.
import { api, apiDownload, qs } from "./client";
import type {
  Account, AssetList, OpsFiguresFromParangOps, AuditRow, BalanceSheetReport, CashFlowReport, ClosingPreview, DailyDay, DailyMonth,
  Dashboard, EquityReport, EventItem, EventResult, GeneralLedgerReport, JournalPage, KasirOverview, Me, NoteSection, NotesReport, OpeningDetail, Party, PartyBalanceData, PayrollAttendance, PayrollDetail, PayrollSetup, ReconciliationPageData,
  ProfitLossReport, Provisional, SalesRecapReport, Settings, TaxReport, TrialBalanceRow, UserRow,
} from "../types";

type Id = { id: number };
/** Hasil hapus opsi master: dihapus permanen, atau dinonaktifkan karena sudah dipakai. */
export type RemoveResult = { id: number; removed: "deleted" | "deactivated"; message: string };

export const authApi = {
  me: () => api<{ user: Me }>("/auth/me"),
  login: (username: string, password: string, totp?: string) =>
    api<{ user?: Me; needTotp?: boolean }>("/auth/login", { method: "POST", body: { username, password, totp } }),
  changePassword: (currentPassword: string, newPassword: string) =>
    api<{ user: Me }>("/auth/change-password", { method: "POST", body: { currentPassword, newPassword } }),
  logout: () => api<{ ok: true }>("/auth/logout", { method: "POST" }),
  totpSetup: () => api<{ secret: string; otpauthUrl: string }>("/auth/totp/setup", { method: "POST" }),
  totpConfirm: (code: string) => api<{ ok: true }>("/auth/totp/confirm", { method: "POST", body: { code } }),
};

export const dailyApi = {
  month: (month: number) => api<DailyMonth>(`/daily-sales${qs({ month })}`),
  kasir: () => api<KasirOverview>("/daily-sales/kasir"),
  staff: () => api<{ id: number; name: string }[]>("/daily-sales/staff"),
  save: (date: string, body: Record<string, unknown>) => api<DailyDay>(`/daily-sales/${date}`, { method: "PUT", body }),
  verify: (date: string) => api<DailyDay>(`/daily-sales/${date}/verify`, { method: "POST" }),
};

export interface JournalInput {
  date: string;
  debitAccountId: number | "";
  creditAccountId: number | "";
  amount: number | null;
  description: string;
  receiptNo: string;
  /** jatuh tempo utang/piutang */
  dueDate?: string;
  eventId: number | "";
  partyId: number | "";
  /** jurnal multi-baris: sebagian nominal dari/ke akun lain di satu sisi; akun utama mendapat sisanya */
  splits?: JournalSplit[];
  /** foto nota: tidak dikirim = tidak diubah, null = dihapus, data URL = foto baru */
  receiptPhoto?: string | null;
}
export interface JournalSplit { side: "D" | "K"; accountId: number | ""; amount: number | null }

/** Bentuk GET /journal/:id (journalService.getJournal). */
export interface JournalDetail {
  id: number;
  voucherNo: string;
  date: string;
  month: number;
  debitAccountId: number;
  creditAccountId: number;
  amount: number;
  description: string;
  receiptNo: string | null;
  dueDate: string | null;
  eventId: number | null;
  partyId: number | null;
  splits: { side: "D" | "K"; accountId: number; amount: number }[];
  hasPhoto: boolean;
}

export const journalApi = {
  list: (f: { q?: string; month?: number | ""; account?: string; event?: string; kind?: string; receipt?: string; page?: number; pageSize?: number }) =>
    api<JournalPage>(`/journal${qs(f)}`),
  get: (id: number) => api<JournalDetail>(`/journal/${id}`),
  photo: (id: number) => api<{ image: string; updatedAt: string }>(`/journal/${id}/photo`),
  create: (body: JournalInput) => api<{ id: number; voucherNo: string }>("/journal", { method: "POST", body: clean(body) }),
  /** Beberapa jurnal sekaligus: tersimpan semua atau tidak sama sekali. */
  createMany: (entries: JournalInput[]) =>
    api<{ id: number; voucherNo: string }[]>("/journal/batch", { method: "POST", body: { entries: entries.map(clean) } }),
  update: (id: number, body: JournalInput) => api<{ id: number; voucherNo: string }>(`/journal/${id}`, { method: "PUT", body: clean(body) }),
  void: (id: number) => api<{ voucherNo: string }>(`/journal/${id}/void`, { method: "POST" }),
  /** Peringatan sebelum menyimpan: tanggal masa depan, kas minus, lebih bayar. Tidak menyimpan apa pun. */
  precheck: (body: JournalInput, editId?: number | null) =>
    api<{ warnings: string[] }>("/journal/precheck", { method: "POST", body: { entry: clean(body), editId: editId ?? null } }),
};

const clean = (b: JournalInput) => ({
  ...b, dueDate: b.dueDate || null, eventId: b.eventId || null, partyId: b.partyId || null,
  splits: (b.splits ?? []).filter((x) => x.accountId || x.amount),
});

/** Utang & piutang per pihak per tanggal (hanya baca). */
export const partyBalanceApi = {
  list: (date: string) => api<PartyBalanceData>(`/party-balances${qs({ date })}`),
};

/** Cocokkan Saldo: kas menurut aplikasi vs mutasi bank / hitung fisik. */
export const reconciliationApi = {
  list: (date: string) => api<ReconciliationPageData>(`/cash-reconciliations${qs({ date })}`),
  create: (body: { accountId: number; date: string; actualBalance: number | null; seenBookBalance: number; note: string }) =>
    api<Id>("/cash-reconciliations", { method: "POST", body }),
  void: (id: number) => api<Id>(`/cash-reconciliations/${id}/void`, { method: "POST" }),
};

/** Dibayar dari akun mana; null = tanpa jurnal pembelian. */
export type AssetPayment = { creditAccountId: number; partyId: number | null; receiptNo: string; dueDate: string | null } | null;
type AssetBody = { name: string; acquiredOn: string; cost: number | null; usefulLifeYears: number; payment?: AssetPayment };
export const assetApi = {
  list: () => api<AssetList>("/assets"),
  create: (body: AssetBody) =>
    api<Id>("/assets", { method: "POST", body }),
  update: (id: number, body: AssetBody) =>
    api<Id>(`/assets/${id}`, { method: "PUT", body }),
  void: (id: number) => api<Id>(`/assets/${id}/void`, { method: "POST" }),
};

/** Jumlah data yang akan dikosongkan (lihat backend/src/services/resetService.ts). */
export interface ResetCounts {
  firstYear: number;
  closedMonth: number;
  dailySales: number; staffBons: number; manualJournals: number; systemJournals: number; assets: number;
  taxFilings: number; opsFigures: number; closings: number; reconciliations: number; openingDetails: number;
  parties: number; events: number; eventNotes: number;
  /** jumlah akun yang saldo awalnya bukan 0 */
  openingBalances: number;
  payrolls: number; payrollRates: number;
  extraYears: number[];
}

/** Reset data: kosongkan semua transaksi (owner). */
export const resetApi = {
  preview: () => api<ResetCounts & { empty: boolean }>("/reset/preview"),
  backup: () => api<unknown>("/reset/backup"),
  /** Cadangan Excel format laporan v2; lebih dari satu tahun buku → .zip. */
  backupExcel: () => apiDownload("/reset/backup.xlsx"),
  run: (body: { confirm: string; password: string }) => api<ResetCounts>("/reset", { method: "POST", body }),
};

/** Gaji (owner). */
export const payrollApi = {
  setup: () => api<PayrollSetup>("/payroll/setup"),
  saveSetup: (body: PayrollSetup) => api<PayrollSetup>("/payroll/setup", { method: "PUT", body }),
  list: () => api<{ year: number; closedMonth: number; rows: { id: number; month: number; status: PayrollDetail["status"] }[] }>("/payroll"),
  create: (month: number) => api<PayrollDetail>("/payroll", { method: "POST", body: { month } }),
  get: (id: number) => api<PayrollDetail>(`/payroll/${id}`),
  save: (id: number, body: { startDate: string; endDate: string; payDate: string; cashAccountId: number | null; lines: (PayrollAttendance & { partyId: number; note: string })[] }) =>
    api<PayrollDetail>(`/payroll/${id}`, { method: "PUT", body }),
  remove: (id: number) => api<Id>(`/payroll/${id}`, { method: "DELETE" }),
  approve: (id: number, expectedNet: number) => api<PayrollDetail>(`/payroll/${id}/approve`, { method: "POST", body: { expectedNet } }),
  reopen: (id: number) => api<PayrollDetail>(`/payroll/${id}/reopen`, { method: "POST" }),
};

export const masterApi = {
  settings: () => api<Settings>("/settings"),
  saveSettings: (body: Partial<Settings>) => api<Settings>("/settings", { method: "PUT", body }),
  accounts: () => api<Account[]>("/accounts"),
  saveAccount: (id: number, body: Partial<Account>) => api<Id>(`/accounts/${id}`, { method: "PUT", body }),
  createAccount: (body: Partial<Account>) => api<Id>("/accounts", { method: "POST", body }),
  removeAccount: (id: number) => api<RemoveResult>(`/accounts/${id}`, { method: "DELETE" }),
  openingDetails: () => api<OpeningDetail[]>("/opening-details"),
  saveOpeningDetails: (accountId: number, rows: { partyId: number; amount: number | null }[]) =>
    api<Id>(`/accounts/${accountId}/opening-details`, { method: "PUT", body: { rows } }),
  parties: () => api<Party[]>("/parties"),
  createParty: (body: { name: string; type: string }) => api<Id>("/parties", { method: "POST", body }),
  updateParty: (id: number, body: Partial<Party>) => api<Id>(`/parties/${id}`, { method: "PUT", body }),
  removeParty: (id: number) => api<RemoveResult>(`/parties/${id}`, { method: "DELETE" }),
  events: () => api<EventItem[]>("/events"),
  saveEventNote: (eventId: number, note: string) => api<Id>(`/events/${eventId}/note`, { method: "PUT", body: { note } }),
  createEvent: (body: { name: string; startDate?: string }) => api<Id>("/events", { method: "POST", body }),
  removeEvent: (id: number) => api<RemoveResult>(`/events/${id}`, { method: "DELETE" }),
};

// `asOf` (YYYY-MM-DD) = laporan sementara per tanggal; tanpa itu laporan resmi s.d. bulan tutup buku.
export const reportApi = {
  dashboard: (asOf?: string) => api<Dashboard>(`/reports/dashboard${qs({ asOf })}`),
  profitLoss: (asOf?: string) => api<ProfitLossReport>(`/reports/profit-loss${qs({ asOf })}`),
  balanceSheet: (asOf?: string) => api<BalanceSheetReport>(`/reports/balance-sheet${qs({ asOf })}`),
  cashFlow: (asOf?: string) => api<CashFlowReport>(`/reports/cash-flow${qs({ asOf })}`),
  equity: (asOf?: string) => api<EquityReport>(`/reports/equity-changes${qs({ asOf })}`),
  trialBalance: (asOf?: string) =>
    api<{ year: number; closedMonth: number; provisional?: Provisional | null; rows: TrialBalanceRow[] }>(`/reports/trial-balance${qs({ asOf })}`),
  generalLedger: (account: string, asOf?: string) => api<GeneralLedgerReport>(`/reports/general-ledger${qs({ account, asOf })}`),
  events: () => api<{ year: number; closedMonth: number; events: EventResult[] }>("/reports/events"),
  salesRecap: () => api<SalesRecapReport>("/reports/sales-recap"),
  tax: () => api<TaxReport>("/reports/tax"),
  notes: (asOf?: string) => api<NotesReport>(`/reports/notes${qs({ asOf })}`),
  saveNotes: (sections: NoteSection[] | null) => api<NotesReport>("/reports/notes", { method: "PUT", body: { sections } }),
};

export const closingApi = {
  preview: () => api<ClosingPreview>("/closing/preview"),
  saveTax: (month: number, body: { reportedRevenue: number | null; pbjtPaid: number | null; sspdNo?: string }) =>
    api<Id>(`/closing/tax-filing/${month}`, { method: "PUT", body }),
  saveOps: (month: number, body: { stockValue: number | null; purchasesTotal: number | null; salesTotal: number | null; note?: string }) =>
    api<Id>(`/closing/ops-figures/${month}`, { method: "PUT", body }),
  /** Hanya mengambil angka dari Parang-ops untuk mengisi form; tidak menyimpan. */
  fromParangOps: (month: number) => api<OpsFiguresFromParangOps>(`/closing/ops-figures/${month}/parang-ops`),
  close: (body: { ackRecurring: boolean; ackNotOkDays: boolean; ackZeroStock?: boolean }) =>
    api<{ month: number; checks: { label: string; ok: boolean }[] }>("/closing/close", { method: "POST", body }),
  reopen: () => api<{ month: number }>("/closing/reopen", { method: "POST" }),
  newYear: () => api<{ year: number }>("/closing/new-year", { method: "POST" }),
};

export const userApi = {
  list: () => api<UserRow[]>("/users"),
  create: (body: Record<string, unknown>) => api<Id & { temporaryPassword: string }>("/users", { method: "POST", body }),
  resetPassword: (id: number) => api<{ temporaryPassword: string }>(`/users/${id}/reset-password`, { method: "POST" }),
  update: (id: number, body: Record<string, unknown>) => api<Id>(`/users/${id}`, { method: "PUT", body }),
  audit: (page = 1) => api<{ total: number; page: number; pageSize: number; rows: AuditRow[] }>(`/audit-logs${qs({ page })}`),
};
