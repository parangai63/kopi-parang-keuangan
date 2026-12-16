import { Prisma, Setting } from "@prisma/client";
import prisma from "../prismaClient";
import { ACC, compute } from "../engine/engine";
import { EngineAsset } from "../engine/types";
import { SessionUser } from "../middleware/auth";
import { badRequest, locked, notFound } from "../utils/httpError";
import { fromISODate, toISODate, yearOf } from "../utils/dates";
import { parseAmount, toNum0 } from "../utils/money";
import { assertDateOpen, getActiveSettings, getFirstFiscalYear } from "./settingsService";
import { computeLedger, loadEngineInput } from "./ledgerService";
import { assertOpeningEditable } from "./masterDataService";
import { logAudit } from "./auditService";

/** Daftar aset + jadwal penyusutan (dihitung mesin, Logika 8). */
export async function listAssets() {
  const { result } = await computeLedger();
  const assets = result.assets;
  return {
    closedMonth: result.closedMonth,
    year: result.year,
    firstYear: await getFirstFiscalYear(),
    assets,
    totals: {
      cost: assets.reduce((s, a) => s + a.cost, 0),
      accumulated: assets.reduce((s, a) => s + a.accumulated, 0),
      bookValue: assets.reduce((s, a) => s + a.bookValue, 0),
    },
    // Cek spesifikasi: total harga = saldo Peralatan, total akumulasi = saldo Akumulasi Penyusutan.
    ledgerCheck: {
      equipmentBalance: result.closingBalance["Peralatan"],
      accumulatedBalance: -result.closingBalance["Akumulasi Penyusutan Peralatan"],
    },
  };
}

interface AssetInput {
  name?: string;
  acquiredOn?: string;
  cost?: unknown;
  usefulLifeYears?: unknown;
}

/**
 * Aset hanya bisa ditambah/diubah jika tanggal perolehannya di bulan yang belum ditutup, supaya penyusutan bulan
 * yang sudah dikunci tidak ikut berubah. Alat lama (dibeli sebelum tahun buku pertama) disusutkan sejak Januari
 * tahun pertama dan masuk lewat saldo awal, jadi hanya boleh selama belum ada bulan yang ditutup.
 */
async function assertAssetDateOpen(s: Setting, iso: string) {
  const firstYear = await getFirstFiscalYear();
  if (yearOf(iso) >= firstYear) return assertDateOpen(s, iso);
  if (yearOf(iso) < 1990) throw badRequest("Periksa lagi tahun perolehannya.");
  if (s.fiscalYear !== firstYear) {
    throw badRequest(`Alat yang dibeli sebelum ${firstYear} diisi di tahun buku ${firstYear}. Ganti tahun buku di pemilih tahun.`);
  }
  if (s.closedMonth > 0) {
    throw locked(`Alat yang dibeli sebelum ${firstYear} mengubah saldo awal dan penyusutan sejak Januari. Owner harus membuka kembali bulan ${firstYear} yang sudah ditutup.`);
  }
  await assertOpeningEditable();
}

type AssetRow = { id: number; name: string; acquiredOn: Date; cost: bigint; usefulLifeYears: number };
const rupiah = (n: number) => `Rp ${n.toLocaleString("id-ID")}`;

/**
 * Simpan perubahan aset. Bila menyangkut alat lama, saldo awal Peralatan dan Akumulasi Penyusutan ikut disamakan
 * dengan daftar alat lama (akumulasi dihitung mesin, jadwal yang sama dengan laporan), dalam satu transaksi.
 */
async function saveAsset(
  user: SessionUser, before: AssetRow | null, after: Omit<AssetRow, "id"> | null,
  write: (tx: Prisma.TransactionClient) => Promise<AssetRow>, action: "CREATE" | "UPDATE" | "VOID",
) {
  const firstYear = await getFirstFiscalYear();
  const isPrior = (a: { acquiredOn: Date } | null) => !!a && yearOf(toISODate(a.acquiredOn)) < firstYear;
  const openings: { id: number; before: bigint; after: bigint }[] = [];

  if (isPrior(before) || isPrior(after)) {
    const input = await loadEngineInput();
    const totals = (assets: EngineAsset[]) => {
      const prior = compute({ ...input, assets }).assets.filter((a) => yearOf(a.acquiredOn) < firstYear);
      return {
        [ACC.PERALATAN]: prior.reduce((n, a) => n + a.cost, 0),
        [ACC.AKUM_PENYUSUTAN]: prior.reduce((n, a) => n + a.priorAccumulated, 0),
      };
    };
    const next = input.assets.filter((a) => a.id !== before?.id);
    if (after) next.push({ name: after.name, acquiredOn: toISODate(after.acquiredOn), cost: toNum0(after.cost), usefulLifeYears: after.usefulLifeYears });
    const [was, will] = [totals(input.assets), totals(next)];
    for (const name of [ACC.PERALATAN, ACC.AKUM_PENYUSUTAN]) {
      const account = await prisma.account.findUnique({ where: { name } });
      if (!account) throw badRequest(`Akun ${name} tidak ditemukan.`);
      // Saldo awal yang pernah diketik manual tidak ditimpa diam-diam.
      if (toNum0(account.openingBalance) !== was[name]) {
        throw badRequest(`Saldo awal ${name} (${rupiah(toNum0(account.openingBalance))}) tidak sama dengan daftar alat lama. Di Akun & Pengaturan, ubah dulu menjadi ${rupiah(was[name])}; setelah itu saldonya terisi otomatis dari daftar ini.`);
      }
      openings.push({ id: account.id, before: account.openingBalance, after: BigInt(will[name]) });
    }
  }

  return prisma.$transaction(async (tx) => {
    const row = await write(tx);
    await logAudit(tx, { userId: user.id, tableName: "fixed_assets", recordId: row.id, action, before: before ?? undefined, after: row });
    for (const o of openings.filter((x) => x.before !== x.after)) {
      await tx.account.update({ where: { id: o.id }, data: { openingBalance: o.after } });
      await logAudit(tx, {
        userId: user.id, tableName: "accounts", recordId: o.id, action: "UPDATE",
        before: { openingBalance: o.before }, after: { openingBalance: o.after, fromAssetId: row.id },
      });
    }
    return row.id;
  });
}

async function validate(i: AssetInput) {
  const s = await getActiveSettings();
  const name = (i.name ?? "").trim();
  if (!name) throw badRequest("Nama aset wajib diisi.");
  if (!i.acquiredOn) throw badRequest("Tanggal perolehan wajib diisi.");
  const acquiredOn = fromISODate(i.acquiredOn);
  await assertAssetDateOpen(s, i.acquiredOn);
  const cost = parseAmount(i.cost, "Harga perolehan", { positive: true })!;
  const life = Number(i.usefulLifeYears);
  if (!Number.isInteger(life) || life < 1 || life > 50) throw badRequest("Masa manfaat harus 1–50 tahun.");
  const account = await prisma.account.findUnique({ where: { name: "Peralatan" } });
  return { name, acquiredOn, cost, usefulLifeYears: life, accountId: account?.id ?? null };
}

export async function createAsset(user: SessionUser, i: AssetInput) {
  const data = await validate(i);
  return saveAsset(user, null, data, (tx) => tx.fixedAsset.create({ data: { ...data, createdById: user.id, updatedById: user.id } }), "CREATE");
}

async function loadEditable(id: number) {
  const s = await getActiveSettings();
  const before = await prisma.fixedAsset.findUnique({ where: { id } });
  if (!before || before.voidedAt) throw notFound("Aset tidak ditemukan.");
  await assertAssetDateOpen(s, toISODate(before.acquiredOn));
  return before;
}

export async function updateAsset(user: SessionUser, id: number, i: AssetInput) {
  const before = await loadEditable(id);
  const data = await validate(i);
  return saveAsset(user, before, data, (tx) => tx.fixedAsset.update({ where: { id }, data: { ...data, updatedById: user.id } }), "UPDATE");
}

export async function voidAsset(user: SessionUser, id: number) {
  const before = await loadEditable(id);
  return saveAsset(user, before, null, (tx) => tx.fixedAsset.update({ where: { id }, data: { voidedAt: new Date(), updatedById: user.id } }), "VOID");
}
