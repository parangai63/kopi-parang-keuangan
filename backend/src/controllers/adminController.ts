// Controller: auth, pengguna, audit log, pengaturan, akun, pihak, event.
import { Request, Response } from "express";
import prisma from "../prismaClient";
import * as auth from "../services/authService";
import * as master from "../services/masterDataService";
import * as reset from "../services/resetService";
import { clearSession, issueSession } from "../middleware/auth";
import { getActiveSettings, serializeSettings } from "../services/settingsService";
import { logAudit } from "../services/auditService";
import { Setting } from "@prisma/client";
import { BULAN } from "../engine/engine";
import { badRequest, locked } from "../utils/httpError";
import { parseAmount } from "../utils/money";

const intParam = (v: unknown, name: string) => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw badRequest(`${name} tidak valid.`);
  return n;
};

// ---------- auth ----------
export async function postLogin(req: Request, res: Response) {
  const { username, password, totp } = req.body ?? {};
  if (typeof username !== "string" || typeof password !== "string" || !username.trim() || !password) {
    throw badRequest("Isi username dan password.");
  }
  const client = String(req.headers["x-forwarded-for"] ?? req.ip ?? "").split(",")[0].trim();
  const r = await auth.login(username, password, client, totp ? String(totp) : undefined);
  if ("needTotp" in r) return res.json({ needTotp: true });
  issueSession(res, r.user);
  res.json({ user: await auth.getMe(r.user.id) });
}
export async function postChangePassword(req: Request, res: Response) {
  const user = await auth.changePassword(req.user!, String(req.body?.currentPassword ?? ""), String(req.body?.newPassword ?? ""));
  issueSession(res, user); // perangkat ini tetap masuk, perangkat lain keluar
  res.json({ user: await auth.getMe(user.id) });
}
export async function postLogout(_req: Request, res: Response) {
  clearSession(res);
  res.json({ ok: true });
}
export async function getMe(req: Request, res: Response) {
  res.json({ user: await auth.getMe(req.user!.id) });
}
export async function postTotpSetup(req: Request, res: Response) {
  res.json(await auth.startTotpSetup(req.user!));
}
export async function postTotpConfirm(req: Request, res: Response) {
  await auth.confirmTotpSetup(req.user!, String(req.body?.code ?? ""));
  res.json({ ok: true });
}

// ---------- pengguna & audit (owner) ----------
export async function getUsers(_req: Request, res: Response) {
  res.json(await auth.listUsers());
}
export async function postUser(req: Request, res: Response) {
  res.status(201).json(await auth.createUser(req.user!, req.body ?? {}));
}
export async function putUser(req: Request, res: Response) {
  res.json(await auth.updateUser(req.user!, intParam(req.params.id, "ID"), req.body ?? {}));
}
export async function postResetPassword(req: Request, res: Response) {
  res.json(await auth.resetPassword(req.user!, intParam(req.params.id, "ID")));
}
export async function getAuditLogs(req: Request, res: Response) {
  res.json(
    await auth.listAuditLogs({
      table: req.query.table ? String(req.query.table) : undefined,
      page: req.query.page ? Number(req.query.page) : undefined,
    }),
  );
}

// ---------- pengaturan ----------
export async function getSettings(_req: Request, res: Response) {
  res.json(serializeSettings(await getActiveSettings()));
}

const RATIO_FIELDS = [
  "pbjtRate", "foodCostLimit", "payrollLimit", "occupancyLimit", "primeCostLimit", "netMarginTarget",
  "opsPurchaseTolerancePct", "opsSalesTolerancePct",
] as const;

/**
 * Sewa otomatis (K5). Tagihan sewa bulan yang sudah ditutup tidak boleh ikut berubah, jadi:
 * bulan mulai harus sesudah bulan tutup buku, dan pengaturan yang sudah menagih bulan tertutup terkunci.
 */
async function rentSettingsInput(before: Setting, b: Record<string, unknown>) {
  const keys = ["rentAnnual", "rentStartMonth", "rentDueDay", "rentPartyId"] as const;
  if (keys.every((k) => b[k] === undefined)) return {};
  const annual = b.rentAnnual === undefined ? before.rentAnnual : parseAmount(b.rentAnnual, "Harga sewa per tahun")!;
  const start = b.rentStartMonth === undefined ? before.rentStartMonth : Number(b.rentStartMonth);
  const dueDay = b.rentDueDay === undefined ? before.rentDueDay : Number(b.rentDueDay);
  const partyId = b.rentPartyId === undefined ? before.rentPartyId : b.rentPartyId ? Number(b.rentPartyId) : null;
  const changed = annual !== before.rentAnnual || start !== before.rentStartMonth || dueDay !== before.rentDueDay || partyId !== before.rentPartyId;
  if (!changed) return {};
  if (!Number.isInteger(start) || start < 0 || start > 12) throw badRequest("Bulan mulai sewa harus 1–12 (0 = tidak aktif).");
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) throw badRequest("Tanggal jatuh tempo sewa harus 1–31.");
  const wasBilling = before.rentAnnual > 0n && before.rentStartMonth >= 1 && before.rentStartMonth <= before.closedMonth;
  if (wasBilling) {
    throw locked(`Sewa sudah ditagih di bulan yang ditutup (mulai ${BULAN[before.rentStartMonth - 1]}). Untuk mengubahnya, owner harus membuka kembali bulan itu, atau ubah di tahun buku berikutnya.`);
  }
  const active = annual > 0n && start > 0;
  if (active) {
    if (start <= before.closedMonth) throw locked(`Bulan ${BULAN[start - 1]} ${before.fiscalYear} sudah ditutup. Pilih bulan mulai sesudah bulan tutup buku.`);
    if (!partyId) throw badRequest("Pilih pemilik tempat (pihak) supaya tagihan sewa tercatat atas namanya.");
    const party = await prisma.party.findUnique({ where: { id: partyId } });
    if (!party) throw badRequest("Pihak pemilik tempat tidak ditemukan.");
  }
  return { rentAnnual: annual, rentStartMonth: start, rentDueDay: dueDay, rentPartyId: partyId };
}

/** closedMonth TIDAK bisa diubah di sini — hanya lewat wizard Tutup Buku / buka kembali. */
export async function putSettings(req: Request, res: Response) {
  const before = await getActiveSettings();
  const b = req.body ?? {};
  const data: Record<string, unknown> = {};
  if (b.businessName !== undefined) {
    if (!String(b.businessName).trim()) throw badRequest("Nama usaha wajib diisi.");
    data.businessName = String(b.businessName).trim();
  }
  for (const f of RATIO_FIELDS) {
    if (b[f] === undefined) continue;
    const n = Number(b[f]);
    if (!isFinite(n) || n < 0 || n > 1) throw badRequest(`${f} harus desimal 0–1 (mis. 0.35 untuk 35%).`);
    data[f] = n;
  }
  if (b.priceIncludesTax !== undefined) data.priceIncludesTax = Boolean(b.priceIncludesTax);
  if (b.accruePbjt !== undefined) data.accruePbjt = Boolean(b.accruePbjt);
  if (b.revenueTarget !== undefined) data.revenueTarget = parseAmount(b.revenueTarget, "Target omzet");
  if (b.cashDiffThreshold !== undefined) data.cashDiffThreshold = parseAmount(b.cashDiffThreshold, "Batas selisih tunai");
  if (b.receiptRequiredFrom !== undefined) data.receiptRequiredFrom = parseAmount(b.receiptRequiredFrom, "Batas nota wajib");
  for (const f of ["preparedBy", "approvedBy"] as const) {
    if (b[f] === undefined) continue;
    const name = String(b[f] ?? "").trim();
    if (name.length > 60) throw badRequest("Nama penanda tangan maksimal 60 huruf.");
    data[f] = name;
  }
  Object.assign(data, await rentSettingsInput(before, b));
  const after = await prisma.setting.update({ where: { id: before.id }, data: { ...data, updatedById: req.user!.id } });
  await logAudit(prisma, { userId: req.user!.id, tableName: "settings", recordId: after.id, action: "UPDATE", before, after });
  res.json(serializeSettings(after));
}

// ---------- akun ----------
export async function getAccounts(_req: Request, res: Response) {
  res.json(await master.listAccounts());
}
export async function postAccount(req: Request, res: Response) {
  res.status(201).json({ id: await master.createAccount(req.user!, req.body ?? {}) });
}
export async function putAccount(req: Request, res: Response) {
  res.json({ id: await master.updateAccount(req.user!, intParam(req.params.id, "ID"), req.body ?? {}) });
}
export async function deleteAccount(req: Request, res: Response) {
  res.json(await master.removeAccount(req.user!, intParam(req.params.id, "ID")));
}
export async function getOpeningDetails(_req: Request, res: Response) {
  res.json(await master.listOpeningDetails());
}
export async function putOpeningDetails(req: Request, res: Response) {
  res.json({ id: await master.replaceOpeningDetails(req.user!, intParam(req.params.id, "ID"), req.body?.rows ?? []) });
}

// ---------- pihak ----------
export async function getParties(req: Request, res: Response) {
  res.json(
    await master.listParties({
      type: req.query.type ? String(req.query.type) : undefined,
      activeOnly: req.query.active === "1",
    }),
  );
}
export async function postParty(req: Request, res: Response) {
  res.status(201).json({ id: await master.upsertParty(req.user!, null, req.body ?? {}) });
}
export async function putParty(req: Request, res: Response) {
  res.json({ id: await master.upsertParty(req.user!, intParam(req.params.id, "ID"), req.body ?? {}) });
}
export async function deleteParty(req: Request, res: Response) {
  res.json(await master.removeParty(req.user!, intParam(req.params.id, "ID")));
}

// ---------- event ----------
export async function getEventList(_req: Request, res: Response) {
  res.json(await master.listEvents());
}
export async function putEventNote(req: Request, res: Response) {
  res.json({ id: await master.addEventNote(req.user!, intParam(req.params.id, "ID"), req.body?.note) });
}
export async function postEvent(req: Request, res: Response) {
  res.status(201).json({ id: await master.createEvent(req.user!, req.body ?? {}) });
}
export async function deleteEvent(req: Request, res: Response) {
  res.json(await master.removeEvent(req.user!, intParam(req.params.id, "ID")));
}

// ---------- reset data: kosongkan semua transaksi (owner) ----------
export async function getResetPreview(_req: Request, res: Response) {
  res.json(await reset.resetPreview());
}
export async function getResetBackup(_req: Request, res: Response) {
  const data = await reset.resetBackup();
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  res.setHeader("Content-Disposition", `attachment; filename="cadangan-reset-${stamp}.json"`);
  res.json(data);
}
export async function getResetBackupExcel(_req: Request, res: Response) {
  const f = await reset.resetBackupExcel();
  res.setHeader("Content-Type", f.contentType);
  res.setHeader("Content-Disposition", `attachment; filename="${f.filename}"`);
  res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
  res.send(f.body);
}
export async function postReset(req: Request, res: Response) {
  res.json(await reset.executeReset(req.user!, req.body ?? {}));
}
