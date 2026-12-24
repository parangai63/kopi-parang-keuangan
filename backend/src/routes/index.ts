// Semua route API + hak akses per peran (tabel "Pengguna & hak akses" di spesifikasi).
// Hak akses dicek DI SERVER untuk setiap permintaan.
import { Router } from "express";
import { requireAuth, requireOwnPassword, requireRole } from "../middleware/auth";
import { asyncHandler as h } from "../utils/httpError";
import * as admin from "../controllers/adminController";
import * as ops from "../controllers/operationsController";
import * as report from "../controllers/reportController";
import * as payroll from "../services/payrollService";
import { listParties } from "../services/masterDataService";
import { requireIntegrationKey } from "../middleware/integrationKey";
import { opsFiguresFromParangOps, revenueForParangOps } from "../services/integrationService";

const OWNER = "OWNER" as const;
const ADMIN = "ADMIN" as const;
const KASIR = "KASIR" as const;
const staff = requireRole(OWNER, ADMIN);
const ownerOnly = requireRole(OWNER);

// ---------- auth (publik hanya /login & /logout) ----------
export const authRoutes = Router();
authRoutes.post("/login", h(admin.postLogin));
authRoutes.post("/logout", h(admin.postLogout));
authRoutes.get("/me", requireAuth, h(admin.getMe));
authRoutes.post("/change-password", requireAuth, h(admin.postChangePassword));
authRoutes.post("/totp/setup", requireAuth, staff, h(admin.postTotpSetup));
authRoutes.post("/totp/confirm", requireAuth, staff, h(admin.postTotpConfirm));

// ---------- Parang-ops, server-ke-server: kunci rahasia pengganti login (baca saja) ----------
export const integrationRoutes = Router();
integrationRoutes.use(requireIntegrationKey);
integrationRoutes.get(
  "/revenue",
  h(async (req, res) => {
    res.json(await revenueForParangOps(String(req.query.from ?? ""), String(req.query.to ?? "")));
  }),
);

// ---------- semua route di bawah wajib login ----------
export const apiRoutes = Router();
apiRoutes.use(requireAuth, requireOwnPassword);

// Omzet harian: kasir boleh (aturan per field ada di dailySalesService).
apiRoutes.get("/daily-sales/kasir", requireRole(KASIR, ADMIN, OWNER), h(ops.getKasirOverview));
apiRoutes.get(
  "/daily-sales/staff",
  requireRole(KASIR, ADMIN, OWNER),
  h(async (_req, res) => {
    // Nama karyawan untuk input bon (kasir tidak punya akses ke modul Pihak).
    const rows = await listParties({ type: "KARYAWAN", activeOnly: true });
    res.json(rows.map((p) => ({ id: p.id, name: p.name })));
  }),
);
apiRoutes.get("/daily-sales", staff, h(ops.getDailyMonth));
apiRoutes.put("/daily-sales/:date", requireRole(KASIR, ADMIN, OWNER), h(ops.putDaily));
apiRoutes.post("/daily-sales/:date/verify", staff, h(ops.postDailyVerify));

// Jurnal: owner & admin input/ubah, hanya owner yang membatalkan.
apiRoutes.get("/journal", staff, h(ops.getJournal));
apiRoutes.get("/journal/:id", staff, h(ops.getJournalById));
apiRoutes.get("/journal/:id/photo", staff, h(ops.getJournalPhoto));
apiRoutes.post("/journal", staff, h(ops.postJournal));
apiRoutes.post("/journal/batch", staff, h(ops.postJournalBatch));
apiRoutes.post("/journal/precheck", staff, h(ops.postJournalPrecheck));
apiRoutes.put("/journal/:id", staff, h(ops.putJournal));
apiRoutes.post("/journal/:id/void", ownerOnly, h(ops.postJournalVoid));

// Cocokkan saldo kas: owner & admin mencatat, hanya owner yang membatalkan.
apiRoutes.get("/cash-reconciliations", staff, h(ops.getReconciliations));
apiRoutes.post("/cash-reconciliations", staff, h(ops.postReconciliation));
apiRoutes.post("/cash-reconciliations/:id/void", ownerOnly, h(ops.postReconciliationVoid));

// Aset tetap
apiRoutes.get("/party-balances", staff, h(ops.getPartyBalances));

apiRoutes.get("/assets", staff, h(ops.getAssets));
apiRoutes.post("/assets", staff, h(ops.postAsset));
apiRoutes.put("/assets/:id", staff, h(ops.putAsset));
apiRoutes.post("/assets/:id/void", ownerOnly, h(ops.postAssetVoid));

// Gaji: tarif dan rincian per orang hanya untuk owner. Admin hanya melihat jurnal totalnya.
const payrollId = (req: { params: Record<string, string> }) => Number(req.params.id) || 0;
apiRoutes.get("/payroll/setup", ownerOnly, h(async (_req, res) => { res.json(await payroll.payrollSetup()); }));
apiRoutes.put("/payroll/setup", ownerOnly, h(async (req, res) => { res.json(await payroll.savePayrollSetup(req.user!, req.body ?? {})); }));
apiRoutes.get("/payroll", ownerOnly, h(async (_req, res) => { res.json(await payroll.listPayrolls()); }));
apiRoutes.post("/payroll", ownerOnly, h(async (req, res) => { res.status(201).json(await payroll.createPayroll(req.user!, req.body?.month)); }));
apiRoutes.get("/payroll/:id", ownerOnly, h(async (req, res) => { res.json(await payroll.getPayroll(payrollId(req))); }));
apiRoutes.put("/payroll/:id", ownerOnly, h(async (req, res) => { res.json(await payroll.savePayroll(req.user!, payrollId(req), req.body ?? {})); }));
apiRoutes.delete("/payroll/:id", ownerOnly, h(async (req, res) => { res.json(await payroll.deletePayroll(req.user!, payrollId(req))); }));
apiRoutes.post("/payroll/:id/approve", ownerOnly, h(async (req, res) => { res.json(await payroll.approvePayroll(req.user!, payrollId(req), req.body?.expectedNet)); }));
apiRoutes.post("/payroll/:id/reopen", ownerOnly, h(async (req, res) => { res.json(await payroll.reopenPayroll(req.user!, payrollId(req))); }));

// Pihak & event
apiRoutes.get("/parties", staff, h(admin.getParties));
apiRoutes.post("/parties", staff, h(admin.postParty));
apiRoutes.put("/parties/:id", staff, h(admin.putParty));
apiRoutes.delete("/parties/:id", staff, h(admin.deleteParty));
apiRoutes.get("/events", staff, h(admin.getEventList));
apiRoutes.post("/events", staff, h(admin.postEvent));
apiRoutes.delete("/events/:id", staff, h(admin.deleteEvent));
apiRoutes.put("/events/:id/note", staff, h(admin.putEventNote));

// Daftar akun & pengaturan: admin lihat, owner ubah.
apiRoutes.get("/accounts", staff, h(admin.getAccounts));
apiRoutes.post("/accounts", ownerOnly, h(admin.postAccount));
apiRoutes.put("/accounts/:id", ownerOnly, h(admin.putAccount));
apiRoutes.delete("/accounts/:id", ownerOnly, h(admin.deleteAccount));
apiRoutes.get("/opening-details", staff, h(admin.getOpeningDetails));
apiRoutes.put("/accounts/:id/opening-details", ownerOnly, h(admin.putOpeningDetails));
apiRoutes.get("/settings", staff, h(admin.getSettings));
apiRoutes.put("/settings", ownerOnly, h(admin.putSettings));

// Tutup buku: admin input angka, hanya owner yang menutup & membuka kembali.
apiRoutes.get("/closing/preview", staff, h(ops.getClosingPreview));
apiRoutes.get("/closing/history", staff, h(ops.getClosingHistory));
apiRoutes.put("/closing/tax-filing/:month", staff, h(ops.putTaxFiling));
apiRoutes.put("/closing/ops-figures/:month", staff, h(ops.putOpsFigures));
// Hanya mengambil angka dari Parang-ops untuk mengisi form; disimpan lewat PUT di atas.
apiRoutes.get(
  "/closing/ops-figures/:month/parang-ops",
  staff,
  h(async (req, res) => {
    res.json(await opsFiguresFromParangOps(Number(req.params.month)));
  }),
);
apiRoutes.post("/closing/close", ownerOnly, h(ops.postClose));
apiRoutes.post("/closing/reopen", ownerOnly, h(ops.postReopen));
apiRoutes.post("/closing/new-year", ownerOnly, h(ops.postNewYear));

// Laporan (hanya baca)
apiRoutes.get("/reports/dashboard", staff, h(report.getDashboard));
apiRoutes.get("/reports/profit-loss", staff, h(report.getProfitLoss));
apiRoutes.get("/reports/balance-sheet", staff, h(report.getBalanceSheet));
apiRoutes.get("/reports/cash-flow", staff, h(report.getCashFlow));
apiRoutes.get("/reports/equity-changes", staff, h(report.getEquityChanges));
apiRoutes.get("/reports/trial-balance", staff, h(report.getTrialBalance));
apiRoutes.get("/reports/general-ledger", staff, h(report.getGeneralLedger));
apiRoutes.get("/reports/events", staff, h(report.getEvents));
apiRoutes.get("/reports/sales-recap", staff, h(report.getSalesRecap));
apiRoutes.get("/reports/tax", staff, h(report.getTax));
apiRoutes.get("/reports/notes", staff, h(report.getNotes));
apiRoutes.put("/reports/notes", ownerOnly, h(report.putNotes));

// Pengguna & riwayat perubahan: owner saja.
apiRoutes.get("/users", ownerOnly, h(admin.getUsers));
apiRoutes.post("/users", ownerOnly, h(admin.postUser));
apiRoutes.put("/users/:id", ownerOnly, h(admin.putUser));
apiRoutes.post("/users/:id/reset-password", ownerOnly, h(admin.postResetPassword));
apiRoutes.get("/audit-logs", ownerOnly, h(admin.getAuditLogs));
apiRoutes.get("/reset/preview", ownerOnly, h(admin.getResetPreview));
apiRoutes.get("/reset/backup", ownerOnly, h(admin.getResetBackup));
apiRoutes.get("/reset/backup.xlsx", ownerOnly, h(admin.getResetBackupExcel));
apiRoutes.post("/reset", ownerOnly, h(admin.postReset));
