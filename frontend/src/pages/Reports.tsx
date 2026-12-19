import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { reportApi } from "../api";
import { BULAN, lastDay, num, periodLabel, reportFilename, provisionalRange, reportPeriod, tgl } from "../utils/format";
import { Field, PageHeader } from "../components/ui";
import ExportMenu from "../components/ExportMenu";
import { toExport } from "../components/reports/ReportTable";
import PeriodToggle from "../components/reports/PeriodToggle";
import Calk, { calkExport } from "../components/reports/Calk";
import type { ExportBundle } from "../utils/exportTable";
import { loadSigners } from "../components/reports/signers";
import { Built, monthCols, Statement } from "../components/reports/Statement";
import { balanceSheetRows, cashFlowRows, equityRows, profitLossRows, trialBalanceRows } from "../components/reports/buildRows";
import GeneralLedger from "../components/reports/GeneralLedger";

type Tab = "lr" | "nr" | "ak" | "pe" | "ck" | "ns" | "bb";
const TABS: [Tab, string][] = [
  ["lr", "Laba Rugi"], ["nr", "Neraca"], ["ak", "Arus Kas"], ["pe", "Perubahan Ekuitas"], ["ck", "CALK"], ["ns", "Neraca Saldo"], ["bb", "Buku Besar"],
];

// Loader stabil (di luar komponen) supaya useApi tidak memuat ulang terus.
const LOADERS: Record<Exclude<Tab, "bb" | "ck">, [string, (asOf?: string) => Promise<Built>]> = {
  lr: ["Laba Rugi", async (asOf) => {
    const r = await reportApi.profitLoss(asOf);
    return { year: r.year, closedMonth: r.closedMonth, provisional: r.provisional, columns: monthCols(r.closedMonth, r.provisional), rows: r.closedMonth ? profitLossRows(r) : [] };
  }],
  nr: ["Neraca", async (asOf) => {
    const r = await reportApi.balanceSheet(asOf);
    return {
      year: r.year, closedMonth: r.closedMonth, provisional: r.provisional, rows: balanceSheetRows(r),
      note: "Jangka pendek = jatuh tempo dalam 12 bulan setelah tanggal laporan, dihitung dari cicilan per bulan di menu Pihak atau jatuh tempo di jurnal."
        + (r.unknownMaturity.length
          ? ` Belum ada cicilan atau jatuh tempo: ${r.unknownMaturity.map((u) => `${u.party || "pihak belum dipilih"} (Rp ${num(u.amount)})`).join(", ")}, jadi seluruhnya masih dianggap di atas 12 bulan.`
          : ""),
      columns: [`1 Jan ${r.year}`, r.provisional ? `${tgl(r.provisional.asOf)}*` : r.closedMonth ? tgl(lastDay(r.year, r.closedMonth)) : "–"],
    };
  }],
  ak: ["Arus Kas", async (asOf) => {
    const r = await reportApi.cashFlow(asOf);
    return {
      year: r.year, closedMonth: r.closedMonth, provisional: r.provisional, columns: monthCols(r.closedMonth, r.provisional), rows: r.closedMonth ? cashFlowRows(r) : [],
      note: "Disusun dari setiap transaksi yang melibatkan tepat satu akun kas, dikelompokkan menurut akun lawannya. Pindah dana antar-kas tidak dihitung.",
    };
  }],
  pe: ["Perubahan Ekuitas", async (asOf) => {
    const r = await reportApi.equity(asOf);
    return { year: r.year, closedMonth: r.closedMonth, provisional: r.provisional, columns: monthCols(r.closedMonth, r.provisional), rows: r.closedMonth ? equityRows(r) : [] };
  }],
  ns: ["Neraca Saldo", async (asOf) => {
    const r = await reportApi.trialBalance(asOf);
    return {
      year: r.year, closedMonth: r.closedMonth, provisional: r.provisional, firstHeader: "Akun", rows: trialBalanceRows(r.rows),
      columns: ["Saldo awal", "Mutasi debet", "Mutasi kredit", "Saldo debet", "Saldo kredit"],
    };
  }],
};

/** Paket laporan bulanan (SAK EMKM): Laba Rugi, Neraca, Arus Kas, Perubahan Ekuitas, CALK dalam satu file. */
async function buildPackage(asOf?: string): Promise<ExportBundle> {
  const keys = ["lr", "nr", "ak", "pe"] as const;
  const [built, notes] = await Promise.all([Promise.all(keys.map((k) => LOADERS[k][1](asOf))), reportApi.notes(asOf)]);
  if (!built[0].closedMonth) throw new Error("Belum ada bulan yang ditutup.");
  const period = reportPeriod(built[0]);
  const signers = await loadSigners(built[0]);
  return {
    filename: reportFilename(`paket-laporan-${built[0].year}-${String(built[0].closedMonth).padStart(2, "0")}`, built[0]),
    parts: [
      ...built.map((b, i) => ({ filename: "", title: LOADERS[keys[i]][0], period, ...toExport(b.columns, b.rows, b.firstHeader), signers })),
      { ...calkExport(notes), signers },
    ],
  };
}

export default function ReportsPage() {
  const [tab, setTab] = useState<Tab>("lr");
  const { user } = useAuth();
  const closed = user?.closedMonth ?? 0;
  const year = user?.fiscalYear ?? 0;
  const { min, max, available: canProvisional } = provisionalRange(year, closed);
  const [picked, setPicked] = useState<boolean | null>(null);
  const [date, setDate] = useState(max);
  // Belum ada bulan ditutup: laporan resmi masih kosong, jadi langsung tampilkan yang sementara.
  const provisional = canProvisional && (picked ?? closed === 0);
  const inRange = date >= min && date <= max;
  const asOf = provisional ? (inRange ? date : max) : undefined;
  return (
    <>
      <PageHeader
        title="Laporan keuangan"
        subtitle={asOf ? `Sementara, data s.d. ${tgl(asOf)}` : user ? periodLabel(year, closed) : ""}
        actions={<ExportMenu label="Paket laporan" disabled={!closed && !asOf} build={() => buildPackage(asOf)} />}
      />
      {canProvisional && (
        <div className="toolbar">
          <PeriodToggle provisional={provisional} onChange={setPicked} />
          {provisional && (
            <Field label="Data sampai tanggal">
              <input type="date" min={min} max={max} value={date} onChange={(e) => setDate(e.target.value)} style={{ maxWidth: 200 }} />
            </Field>
          )}
          {provisional && !inRange && (
            <p className="note neg" role="alert">
              Pilih tanggal {tgl(min)} – {tgl(max)}. Laporan di bawah memakai {tgl(max)}.
              {closed > 0 && ` Untuk ${BULAN[closed - 1]} dan sebelumnya, buka Resmi.`}
            </p>
          )}
        </div>
      )}
      <div className="tabs" role="tablist">
        {TABS.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)}>
            {l}
          </button>
        ))}
      </div>
      {tab === "bb" ? <GeneralLedger asOf={asOf} /> : tab === "ck" ? <Calk asOf={asOf} /> : <Statement key={tab} title={LOADERS[tab][0]} load={LOADERS[tab][1]} asOf={asOf} signed />}
    </>
  );
}
