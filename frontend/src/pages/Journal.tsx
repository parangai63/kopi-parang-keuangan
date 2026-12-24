import { useEffect, useState } from "react";
import { Camera, Pencil, Trash2 } from "lucide-react";
import { journalApi, masterApi } from "../api";
import { useApi } from "../utils/useApi";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { BULAN, num, rp, tgl } from "../utils/format";
import { ErrorBox, Field, Loading, PageHeader, Pill } from "../components/ui";
import ExportMenu from "../components/ExportMenu";
import JournalForm from "../components/JournalForm";
import QuickEntry, { QUICK, QuickKind } from "../components/QuickEntry";
import AccountSelect from "../components/AccountSelect";
import Select from "../components/Select";
import { ReceiptPhotoViewer } from "../components/ReceiptPhoto";

const PAGE_SIZE = 60;

async function fetchAllRows(f: Parameters<typeof journalApi.list>[0]) {
  const rows = [];
  for (let page = 1; ; page++) {
    const r = await journalApi.list({ ...f, page, pageSize: 500 });
    rows.push(...r.rows.map((j) => ({ ...j, amount: num(j.amount) })));
    if (page * 500 >= r.total) return rows;
  }
}

/** Jurnal transaksi — susunan sama dengan vJurnal() di rancangan original. */
export default function JournalPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [f, setF] = useState({ q: "", month: "" as number | "", account: "", event: "", kind: "", receipt: "" });
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  // null = form tertutup, "new" = transaksi baru, angka = id jurnal yang diedit.
  const [form, setForm] = useState<null | "new" | number>(null);
  const [viewPhoto, setViewPhoto] = useState<{ id: number; title: string } | null>(null);
  const [quick, setQuick] = useState<QuickKind | null>(null);
  const accounts = useApi(() => masterApi.accounts(), []);
  const events = useApi(() => masterApi.events(), []);
  const parties = useApi(() => masterApi.parties(), []);
  const list = useApi(() => journalApi.list({ ...f, page, pageSize: PAGE_SIZE }), [f, page]);

  // Debounce pencarian teks.
  useEffect(() => {
    const t = setTimeout(() => { setF((s) => ({ ...s, q })); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [q]);

  const setFilter = (patch: Partial<typeof f>) => { setF((s) => ({ ...s, ...patch })); setPage(1); };

  async function voidEntry(id: number, voucherNo: string) {
    if (!window.confirm(`Batalkan jurnal ${voucherNo}? Data tidak dihapus permanen dan tercatat di riwayat.`)) return;
    try {
      await journalApi.void(id);
      toast(`${voucherNo} dibatalkan.`);
      list.reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : "Gagal membatalkan.", "error");
    }
  }

  const d = list.data;
  const pages = d ? Math.ceil(d.total / PAGE_SIZE) : 1;
  const isOwner = user?.role === "OWNER";
  const canEdit = isOwner || user?.role === "ADMIN";
  // Sama dengan assertDateOpen di server: hanya tahun buku aktif dan bulan yang belum ditutup.
  const editable = (j: { kind: string; id?: number; year: number; month: number; sourceType?: string }) =>
    j.kind === "UMUM" && j.sourceType !== "fixed_asset" && j.sourceType !== "payroll" && !!j.id && j.year === user?.fiscalYear && j.month > (user?.closedMonth ?? 0);

  // Baris yang barusan disimpan: disorot sebentar dan digulir ke tengah layar setelah daftar dimuat ulang.
  const [savedId, setSavedId] = useState<number | null>(null);
  useEffect(() => {
    if (savedId === null) return;
    const row = document.querySelector(`tr[data-id="${savedId}"]`);
    if (row) row.scrollIntoView({ behavior: "smooth", block: "center" });
    else toast("Transaksi tersimpan, tapi tidak tampil di halaman/filter ini (mungkin tanggalnya berubah).");
    const t = setTimeout(() => setSavedId(null), 3000);
    return () => clearTimeout(t);
  }, [savedId]); // eslint-disable-line react-hooks/exhaustive-deps

  function startEdit(id: number) {
    setQuick(null);
    setForm(id);
    setSavedId(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeForm() {
    // Batal edit: kembali ke baris asal agar tidak perlu mencarinya lagi.
    if (typeof form === "number") {
      document.querySelector(`tr[data-id="${form}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    setForm(null);
  }

  async function showSaved(message: string, id: number) {
    toast(message);
    setForm(null);
    setQuick(null);
    // Tunggu daftar terbaru dulu (useApi menampilkan data lama selama memuat), baru sorot barisnya.
    await list.reload();
    setSavedId(id);
  }

  return (
    <>
      <PageHeader
        title="Jurnal transaksi"
        subtitle={d ? `${num(d.total)} transaksi · total ${rp(d.totalAmount)}` : ""}
        actions={
          <>
            {form === null && <button className="btn" onClick={() => { setQuick(null); setForm("new"); }}>+ Transaksi baru</button>}
            <ExportMenu
              disabled={!d}
              build={async () => ({
                filename: "jurnal",
                title: "Jurnal transaksi",
                period: f.month ? BULAN[(f.month as number) - 1] : "Semua bulan",
                columns: [
                  { header: "No. bukti", key: "voucherNo" }, { header: "Tanggal", key: "date" },
                  { header: "Debet", key: "debit" }, { header: "Kredit", key: "credit" },
                  { header: "Nominal", key: "amount", numeric: true }, { header: "Keterangan", key: "description" },
                  { header: "Event", key: "event" }, { header: "Pihak", key: "party" }, { header: "No. nota", key: "receiptNo" },
                ],
                // Seluruh hasil filter (semua halaman), bukan hanya halaman yang tampil.
                rows: await fetchAllRows(f),
              })}
            />
          </>
        }
      />
      {canEdit && form === null && accounts.data && (
        <div className="btns" role="group" aria-label="Transaksi cepat" style={{ margin: "0 0 14px" }}>
          {(Object.keys(QUICK) as QuickKind[]).filter((k) => k !== "sewa" || !!list.data?.rent).map((k) => (
            <button key={k} className={`btn sm ${quick === k ? "" : "ghost"}`} aria-pressed={quick === k} onClick={() => setQuick(quick === k ? null : k)}>
              {QUICK[k].label}
            </button>
          ))}
        </div>
      )}
      {quick && form === null && accounts.data && (
        <QuickEntry
          key={quick}
          kind={quick}
          rent={list.data?.rent}
          accounts={accounts.data}
          parties={parties.data ?? []}
          onCancel={() => setQuick(null)}
          onSaved={(nos, id) => showSaved(`${QUICK[quick].label} tersimpan sebagai ${nos}.`, id)}
        />
      )}
      {form !== null && accounts.data && (
        <JournalForm
          key={String(form)}
          accounts={accounts.data}
          events={events.data ?? []}
          parties={parties.data ?? []}
          receiptRequiredFrom={d?.receiptRequiredFrom ?? 0}
          editId={form === "new" ? undefined : form}
          onMasterChanged={() => { accounts.reload(); events.reload(); parties.reload(); }}
          onCancel={closeForm}
          onSaved={(no, id) => showSaved(form === "new" ? `Tersimpan sebagai ${no}.` : `${no} diperbarui.`, id)}
        />
      )}
      <div className="toolbar">
        <Field label="Cari" className="q">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="keterangan, no. bukti, pihak, nota" />
        </Field>
        <Field label="Bulan">
          <Select
            value={f.month}
            options={BULAN.map((b, i) => ({ value: i + 1, label: b }))}
            onChange={(v) => setFilter({ month: v })}
            placeholder="Semua bulan"
            allowEmpty
            searchable={false}
            ariaLabel="Filter bulan"
          />
        </Field>
        <Field label="Akun">
          <AccountSelect accounts={accounts.data ?? []} value={f.account} byName blank="Semua akun" onChange={(v) => setFilter({ account: String(v) })} ariaLabel="Filter akun" />
        </Field>
        <Field label="Event">
          <Select
            value={f.event}
            options={(events.data ?? []).map((ev) => ({ value: ev.name, label: ev.name }))}
            onChange={(v) => setFilter({ event: v })}
            placeholder="Semua event"
            allowEmpty
            ariaLabel="Filter event"
          />
        </Field>
        <Field label="Jenis">
          <Select
            value={f.kind}
            options={[{ value: "UMUM", label: "Input manual" }, { value: "AUTO", label: "Otomatis sistem" }]}
            onChange={(v) => setFilter({ kind: v })}
            placeholder="Semua jenis"
            allowEmpty
            ariaLabel="Filter jenis jurnal"
          />
        </Field>
        <Field label="Nota">
          <Select
            value={f.receipt}
            options={[{ value: "missing", label: "Belum ada nota" }]}
            onChange={(v) => setFilter({ receipt: v })}
            placeholder="Semua"
            allowEmpty
            searchable={false}
            ariaLabel="Filter nota"
          />
        </Field>
      </div>
      {list.loading ? (
        <Loading />
      ) : list.error || !d ? (
        <ErrorBox message={list.error ?? "Gagal memuat."} onRetry={list.reload} />
      ) : (
        <div className="tw">
          <table className="t">
            <thead>
              <tr>
                <th>No. bukti</th><th>Tanggal</th><th>Debet</th><th>Kredit</th><th className="r">Nominal</th><th>Keterangan</th>
                {canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {d.rows.map((j, i) => {
                // Jurnal multi-baris tampil sebagai beberapa pasangan dengan nomor bukti yang sama.
                const cont = i > 0 && j.kind === "UMUM" && d.rows[i - 1].voucherNo === j.voucherNo;
                return (
                <tr
                  key={`${j.voucherNo}-${i}`}
                  data-id={cont ? undefined : j.id}
                  className={j.id && j.id === form ? "editing" : j.id && j.id === savedId ? "just-saved" : undefined}
                  aria-current={j.id && j.id === form ? "true" : undefined}
                >
                  <td className="mono acc">
                    {j.kind === "UMUM" ? (
                      <>
                        {cont ? <span className="note">↳</span> : j.voucherNo}
                        {!cont && j.id === form && <> <Pill tone="auto">sedang diedit</Pill></>}
                      </>
                    ) : <Pill tone={j.kind === "OTOMATIS" ? "auto" : "adj"}>{j.kind === "OTOMATIS" ? "otomatis" : "penyesuaian"}</Pill>}
                  </td>
                  <td className="acc">{tgl(j.date)}</td>
                  <td className="acc">{j.debit}</td>
                  <td className="acc">{j.credit}</td>
                  <td className="r">{num(j.amount)}</td>
                  <td className="ket">
                    {j.description}
                    {j.event && <> <Pill tone="tag">{j.event}</Pill></>}
                    {j.sourceType === "fixed_asset" && <> <Pill tone="tag">dari Aset Tetap</Pill></>}
                    {j.sourceType === "payroll" && <> <Pill tone="tag">dari Gaji</Pill></>}
                    {j.party && <span className="note"> · {j.party}</span>}
                    {j.receiptNo && <span className="note"> · {/^\s*tanpa nota/i.test(j.receiptNo) ? "" : "nota "}{j.receiptNo}</span>}
                    {!cont && j.hasPhoto && j.id && (
                      <>
                        {" "}
                        <button className="iconbtn" title="Lihat foto nota" aria-label={`Foto nota ${j.voucherNo}`}
                          onClick={() => setViewPhoto({ id: j.id!, title: `Foto nota ${j.voucherNo}` })}
                          style={{ verticalAlign: "middle" }}>
                          <Camera />
                        </button>
                      </>
                    )}
                    {j.missingReceipt && (d.receiptRequiredFrom > 0 || f.receipt) && <> <Pill tone="wait">belum ada nota</Pill></>}
                  </td>
                  {canEdit && (
                    <td className="act">
                      {!cont && editable(j) && (
                        <>
                          <button className="iconbtn" title="Ubah" aria-label={`Ubah ${j.voucherNo}`} onClick={() => startEdit(j.id!)}>
                            <Pencil />
                          </button>
                          {isOwner && (
                            <button className="iconbtn" title="Batalkan (soft delete)" aria-label={`Batalkan ${j.voucherNo}`} onClick={() => voidEntry(j.id!, j.voucherNo)}>
                              <Trash2 />
                            </button>
                          )}
                        </>
                      )}
                    </td>
                  )}
                </tr>
                );
              })}
              {!d.rows.length && <tr><td colSpan={canEdit ? 7 : 6} className="empty-row">Tidak ada transaksi yang cocok dengan filter.</td></tr>}
            </tbody>
          </table>
          {pages > 1 && (
            <div className="pager">
              <span>Halaman {page} dari {pages}</span>
              <div className="btns">
                <button className="btn ghost sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Sebelumnya</button>
                <button className="btn ghost sm" disabled={page >= pages} onClick={() => setPage((p) => p + 1)}>Berikutnya</button>
              </div>
            </div>
          )}
        </div>
      )}
      {viewPhoto && <ReceiptPhotoViewer id={viewPhoto.id} title={viewPhoto.title} onClose={() => setViewPhoto(null)} />}
    </>
  );
}
