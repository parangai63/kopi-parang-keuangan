// Laporan SEMENTARA per tanggal (spesifikasi Logika 15): data dipotong s.d. satu tanggal di bulan yang
// belum ditutup, lalu dihitung mesin yang sama. Fungsi murni; engine.ts tidak berubah.
import { ACC, BULAN, compute, lastDayOfMonth } from "./engine";
import { EngineInput, EngineResult } from "./types";

export interface Provisional {
  /** Tanggal batas data, 'YYYY-MM-DD'. */
  asOf: string;
  /** Bulan terakhir yang benar-benar ditutup; kolom sesudahnya masih bisa berubah. */
  officialClosedMonth: number;
  /** Hal yang membuat angka ini belum final, dalam kalimat untuk pembaca laporan. */
  notes: string[];
  /** Laba belum bisa dinilai: gaji, sewa, atau nilai stok akhir sebuah bulan belum ada. */
  incomplete: boolean;
}

const monthOf = (iso: string) => Number(iso.slice(5, 7));

/** Hanya data bertanggal s.d. `asOf`. Nilai stok akhir bulan tidak dipakai sebelum bulannya berakhir. */
export function cutInput(input: EngineInput, asOf: string): EngineInput {
  const m = monthOf(asOf);
  const monthEnded = asOf === lastDayOfMonth(input.settings.year, m);
  const until = <T>(byMonth: Record<number, T>, last: number) =>
    Object.fromEntries(Object.entries(byMonth).filter(([k]) => Number(k) <= last)) as Record<number, T>;
  return {
    ...input,
    settings: {
      ...input.settings, closedMonth: m,
      ...(input.settings.rent ? { rent: { ...input.settings.rent, through: input.settings.rent.through < asOf ? input.settings.rent.through : asOf } } : {}),
    },
    daily: input.daily.filter((d) => d.date <= asOf),
    journal: input.journal.filter((j) => j.date <= asOf),
    assets: input.assets.filter((a) => a.acquiredOn <= asOf),
    taxFilings: until(input.taxFilings, m),
    ops: until(input.ops, monthEnded ? m : m - 1),
  };
}

/** `today` (WIB) dipakai supaya omzet hari ini yang memang belum diisi tidak dihitung kurang. */
export function computeProvisional(input: EngineInput, asOf: string, today: string): { result: EngineResult; provisional: Provisional } {
  const official = input.settings.closedMonth;
  const cut = cutInput(input, asOf);
  const result = compute(cut);
  // Jurnal otomatis bertanggal akhir bulan; di bulan yang dipotong, tampilkan per tanggal laporan.
  for (const j of result.allJournal) if (j.date > asOf) j.date = asOf;
  return { result, provisional: { asOf, officialClosedMonth: official, ...buildNotes(cut, result, official, asOf, today) } };
}

function buildNotes(input: EngineInput, R: EngineResult, official: number, asOf: string, today: string): { notes: string[]; incomplete: boolean } {
  const m = monthOf(asOf);
  // Yang diperiksa: bulan yang belum ditutup. Bila belum pernah tutup buku, mulai dari bulan pertama yang
  // punya data, supaya bulan sebelum aplikasi dipakai tidak ikut diingatkan.
  const open = Array.from({ length: m - official }, (_, i) => official + 1 + i);
  const firstUsed = open.find((x) => R.months[x].openDays > 0 || R.manualJournal.some((j) => j.month === x));
  const active = official > 0 ? open : open.filter((x) => firstUsed !== undefined && x >= firstUsed);
  // [1,2,3,9] → "Januari–Maret, September"
  const names = (ms: number[]) => {
    const runs: [number, number][] = [];
    for (const x of ms) {
      const last = runs[runs.length - 1];
      if (last && last[1] === x - 1) last[1] = x;
      else runs.push([x, x]);
    }
    return runs.map(([a, b]) => (a === b ? BULAN[a - 1] : `${BULAN[a - 1]}–${BULAN[b - 1]}`)).join(", ");
  };
  const notes: string[] = [];
  let incomplete = false;

  const filled = new Set(R.days.filter((d) => d.calc.totalPos > 0).map((d) => d.date));
  let empty = 0;
  for (const x of active) {
    const last = Number(lastDayOfMonth(R.year, x).slice(8));
    for (let d = 1; d <= last; d++) {
      const iso = `${R.year}-${String(x).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      if (iso <= asOf && iso < today && !filled.has(iso)) empty++;
    }
  }
  if (empty) notes.push(`${empty} hari belum ada omzet (abaikan bila kedai tutup).`);

  const notOk = active.reduce((s, x) => s + R.months[x].notOkDays, 0);
  if (notOk) notes.push(`${notOk} hari omzet belum direalisasi atau perlu dicek.`);

  const noStock = active.filter((x) => input.ops[x]?.stockValue == null);
  if (noStock.length) incomplete = true;
  if (noStock.length) notes.push(`HPP ${names(noStock)} masih sebesar pembelian, karena nilai stok akhir bulan belum ada.`);

  const openingCash = input.accounts.filter((a) => a.cashCategory === "KAS");
  if (active.length && openingCash.every((a) => !a.openingBalance)) {
    notes.push("Saldo awal kas dan bank masih Rp 0, jadi saldo kas belum tentu sama dengan uang sebenarnya.");
  }

  for (const [account, label] of [[ACC.GAJI, "Gaji"], [ACC.SEWA, "Sewa"]]) {
    const missing = active.filter((x) => !R.profitLoss[x].opex[account]);
    if (missing.length) {
      incomplete = true;
      notes.push(`${label} ${names(missing)} belum dicatat.`);
    }
  }

  const noFiling = active.filter((x) => R.months[x].totalPos > 0 && input.taxFilings[x]?.pbjtPaid == null);
  if (input.settings.accruePbjt && noFiling.length) notes.push(`PBJT ${names(noFiling)} masih estimasi, karena data SSPD belum diisi.`);

  if (asOf !== lastDayOfMonth(R.year, m) && R.assets.some((a) => a.schedule[m] > 0)) {
    notes.push(`Penyusutan ${BULAN[m - 1]} sudah dihitung satu bulan penuh.`);
  }
  for (const c of R.checks) if (!c.ok && c.level !== "warn") notes.push(`Cek gagal: ${c.label}, selisih Rp ${c.diff.toLocaleString("id-ID")}.`);
  return { notes, incomplete };
}
