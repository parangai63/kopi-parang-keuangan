// Cadangan Excel untuk Reset data: seluruh data dalam format KOPI_PARANG_LAPORAN_KEUANGAN_2026_v2.xlsx,
// satu file per tahun buku (rumus v2 hanya untuk satu tahun). Lebih dari satu tahun → dibungkus .zip.
// Pembangunan file ada di backupExcel/buildWorkbook.ts (murni, diuji dengan `npm run check:backup`).
//
// File ini juga bisa dimasukkan kembali lewat `npm run seed:legacy -- <file>.xlsx` (pembaca format v2 yang sama).
// Sheet LAMPIRAN (bon per karyawan, nomor nota, jurnal dibatalkan, Parang-ops, dll.) belum ikut terbaca oleh skrip itu;
// cadangan JSON tetap yang paling lengkap.
import fs from "fs";
import path from "path";
import JSZip from "jszip";
import { Setting } from "@prisma/client";
import prisma from "../prismaClient";
import { toISODate } from "../utils/dates";
import { decToNum, toNum, toNum0 } from "../utils/money";
import { HttpError } from "../utils/httpError";
import { loadEngineInput } from "./ledgerService";
import { BackupCapacityError, BackupYearMeta, buildYearWorkbook } from "./backupExcel/buildWorkbook";

const TEMPLATE_PATH = path.resolve(__dirname, "../../templates/laporan-keuangan-v2.xlsx");

const wib = (d: Date) =>
  new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" }).format(d);
const iso = (d: Date | null | undefined) => (d ? toISODate(d) : null);

async function yearMeta(s: Setting, firstYear: number, generatedAt: string): Promise<BackupYearMeta> {
  const Y = s.fiscalYear;
  const from = new Date(Date.UTC(Y, 0, 1));
  const to = new Date(Date.UTC(Y + 1, 0, 1));
  // Query berurutan: pool koneksi Supabase (mode session) kecil.
  const accounts = await prisma.account.findMany({ orderBy: { code: "asc" } });
  const details = Y === firstYear
    ? await prisma.openingBalanceDetail.findMany({ include: { account: true, party: true }, orderBy: [{ account: { code: "asc" } }, { id: "asc" }] })
    : [];
  const events = await prisma.event.findMany({ include: { eventNotes: { orderBy: { createdAt: "asc" } } }, orderBy: { name: "asc" } });
  const parties = await prisma.party.findMany({ orderBy: { name: "asc" } });
  const journals = await prisma.journalEntry.findMany({
    where: { kind: "UMUM", date: { gte: from, lt: to } },
    include: { lines: { include: { account: true } }, event: true, party: true },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  const voidedAssets = await prisma.fixedAsset.findMany({ where: { voidedAt: { not: null }, acquiredOn: { lt: to } }, orderBy: { acquiredOn: "asc" } });
  const filings = await prisma.taxFiling.findMany({ where: { year: Y }, orderBy: { month: "asc" } });
  const ops = await prisma.opsMonthlyFigure.findMany({ where: { year: Y }, orderBy: { month: "asc" } });
  const closings = await prisma.periodClosing.findMany({ where: { year: Y }, orderBy: [{ closedAt: "asc" }] });
  const reconciliations = await prisma.cashReconciliation.findMany({
    where: { voidedAt: null, date: { gte: from, lt: to } }, include: { account: true }, orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  const notes = await prisma.reportNote.findMany({ where: { fiscalYear: Y }, orderBy: { sortOrder: "asc" } });

  return {
    businessName: s.businessName,
    revenueTarget: toNum0(s.revenueTarget),
    receiptRequiredFrom: toNum0(s.receiptRequiredFrom),
    preparedBy: s.preparedBy,
    approvedBy: s.approvedBy,
    limits: {
      foodCost: decToNum(s.foodCostLimit), payroll: decToNum(s.payrollLimit), occupancy: decToNum(s.occupancyLimit),
      primeCost: decToNum(s.primeCostLimit), netMargin: decToNum(s.netMarginTarget),
    },
    accountMeta: Object.fromEntries(accounts.map((a) => [a.code, { reportLine: a.reportLine, description: a.description, isActive: a.isActive }])),
    openingDetails: details.map((d) => ({ account: d.account.name, party: d.party.name, amount: toNum0(d.amount) })),
    events: events.map((e) => ({
      name: e.name, startDate: iso(e.startDate), notes: e.notes,
      log: e.eventNotes.map((n) => ({ date: wib(n.createdAt), note: n.note })),
    })),
    parties: parties.map((p) => ({ name: p.name, type: p.type, isActive: p.isActive, monthlyInstallment: toNum(p.monthlyInstallment) })),
    journalLog: journals.map((j) => {
      const debit = j.lines.find((l) => l.debit > 0n);
      const credit = j.lines.find((l) => l.credit > 0n);
      return {
        voucherNo: j.voucherNo, date: toISODate(j.date), receiptNo: j.receiptNo ?? "", dueDate: j.dueDate ? toISODate(j.dueDate) : null, voidedAt: j.voidedAt ? wib(j.voidedAt) : null,
        debit: debit?.account.name ?? "", credit: credit?.account.name ?? "", amount: toNum0(debit?.debit ?? credit?.credit),
        description: j.description, event: j.event?.name ?? "", party: j.party?.name ?? "",
      };
    }),
    voidedAssets: voidedAssets.map((a) => ({
      name: a.name, acquiredOn: toISODate(a.acquiredOn), cost: toNum0(a.cost), usefulLifeYears: a.usefulLifeYears, voidedAt: wib(a.voidedAt!),
    })),
    taxFilings: filings.map((f) => ({
      month: f.month, reportedRevenue: toNum(f.reportedRevenue), pbjtPaid: toNum(f.pbjtPaid), sspdNo: f.sspdNo, filedOn: iso(f.filedOn),
    })),
    ops: ops.map((o) => ({
      month: o.month, stockValue: toNum(o.stockValue), purchasesTotal: toNum(o.purchasesTotal), salesTotal: toNum(o.salesTotal), note: o.note,
    })),
    closings: closings.map((c) => ({ month: c.month, closedAt: wib(c.closedAt), reopenedAt: c.reopenedAt ? wib(c.reopenedAt) : null })),
    reconciliations: reconciliations.map((c) => ({
      date: toISODate(c.date), account: c.account.name, bookBalance: toNum0(c.bookBalance), actualBalance: toNum0(c.actualBalance), note: c.note,
    })),
    reportNotes: notes.map((n) => ({ sortOrder: n.sortOrder, title: n.title, body: n.body })),
    generatedAt,
  };
}

/** Semua tahun buku → satu .xlsx (satu tahun) atau .zip berisi satu .xlsx per tahun. */
export async function buildExcelBackup(): Promise<{ filename: string; contentType: string; body: Buffer }> {
  const template = fs.readFileSync(TEMPLATE_PATH);
  const years = await prisma.setting.findMany({ orderBy: { fiscalYear: "asc" } });
  if (!years.length) throw new HttpError(500, "Pengaturan tahun buku belum ada.");
  const now = new Date();
  const generatedAt = wib(now);
  const stamp = now.toISOString().slice(0, 19).replace(/[:T]/g, "-");

  const files: { name: string; body: Buffer }[] = [];
  for (const s of years) {
    const input = await loadEngineInput(prisma, s);
    const meta = await yearMeta(s, years[0].fiscalYear, generatedAt);
    try {
      files.push({ name: `KOPI_PARANG_LAPORAN_KEUANGAN_${s.fiscalYear}.xlsx`, body: await buildYearWorkbook(template, input, meta) });
    } catch (e) {
      if (e instanceof BackupCapacityError) throw new HttpError(422, `Tahun buku ${s.fiscalYear}: ${e.message}`);
      throw e;
    }
  }

  if (files.length === 1) {
    return {
      filename: `cadangan-reset-${stamp}.xlsx`,
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      body: files[0].body,
    };
  }
  const zip = new JSZip();
  for (const f of files) zip.file(f.name, f.body);
  return {
    filename: `cadangan-reset-${stamp}-excel.zip`,
    contentType: "application/zip",
    body: await zip.generateAsync({ type: "nodebuffer", compression: "STORE" }),
  };
}
