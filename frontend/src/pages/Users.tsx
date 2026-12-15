import { FormEvent, useState } from "react";
import { userApi } from "../api";
import { useApi } from "../utils/useApi";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { ErrorBox, Field, Loading, PageHeader, Panel, Pill, ROLE_LABEL } from "../components/ui";
import type { Role, UserRow } from "../types";
import Select from "../components/Select";

const EMPTY = { id: null as number | null, name: "", username: "", role: "KASIR" as Role };
const waktu = (iso: string) => new Date(iso).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" });

function StatusPill({ u }: { u: UserRow }) {
  if (!u.isActive) return <Pill>nonaktif</Pill>;
  if (!u.username || !u.hasPassword) return <Pill tone="wait">belum bisa masuk</Pill>;
  if (u.locked) return <Pill tone="bad">terkunci 15 menit</Pill>;
  if (u.mustChangePassword) return <Pill tone="wait">password sementara</Pill>;
  return <Pill tone="ok">aktif</Pill>;
}

/** Kelola pengguna (login username + password) dan riwayat perubahan (audit log). Owner saja. */
export default function UsersPage() {
  const { user, refresh } = useAuth();
  const toast = useToast();
  const users = useApi(() => userApi.list(), []);
  const [auditPage, setAuditPage] = useState(1);
  const audit = useApi(() => userApi.audit(auditPage), [auditPage]);
  const [form, setForm] = useState(EMPTY);
  const [temp, setTemp] = useState<{ name: string; username: string; password: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try {
      await action();
      users.reload();
      audit.reload();
    } catch (err) {
      toast(err instanceof Error ? err.message : "Gagal.", "error");
    } finally {
      setBusy(false);
    }
  }

  function save(e: FormEvent) {
    e.preventDefault();
    const { id, ...body } = form;
    run(async () => {
      if (id) {
        await userApi.update(id, body);
        toast(`Pengguna ${body.name} disimpan.`);
        if (id === user?.id) await refresh();
      } else {
        const r = await userApi.create(body);
        setTemp({ name: body.name, username: body.username.trim().toLowerCase(), password: r.temporaryPassword });
      }
      setForm(EMPTY);
    });
  }

  function reset(u: UserRow) {
    if (!window.confirm(`Reset password ${u.name}? Password lama tidak berlaku lagi dan semua perangkatnya keluar.`)) return;
    run(async () => {
      const r = await userApi.resetPassword(u.id);
      setTemp({ name: u.name, username: u.username ?? "", password: r.temporaryPassword });
    });
  }

  function toggle(u: UserRow) {
    if (u.isActive && !window.confirm(`Nonaktifkan ${u.name}? Semua perangkatnya langsung keluar.`)) return;
    run(() => userApi.update(u.id, { isActive: !u.isActive }).then(() => undefined));
  }

  async function copy() {
    if (!temp) return;
    try {
      await navigator.clipboard.writeText(temp.password);
      toast("Password sementara disalin.");
    } catch {
      toast("Tidak bisa menyalin otomatis. Catat manual.", "error");
    }
  }

  return (
    <>
      <PageHeader title="Pengguna & riwayat perubahan" subtitle="Login memakai username dan password. Akun di sini terpisah dari akun Parang-ops." />
      <div className="grid">
        <Panel title="Pengguna" hint="Pengguna baru mendapat password sementara, lalu wajib membuat password sendiri saat pertama masuk.">
          <form className="toolbar" onSubmit={save}>
            <Field label="Nama" className="q"><input autoComplete="off" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Username">
              <input autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={30} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
            </Field>
            <Field label="Peran">
              <Select
                value={form.role}
                options={(Object.keys(ROLE_LABEL) as Role[]).map((r) => ({ value: r, label: ROLE_LABEL[r] }))}
                onChange={(v) => v && setForm({ ...form, role: v })}
                ariaLabel="Peran"
              />
            </Field>
            <button className="btn" type="submit" disabled={busy || !form.name.trim() || !form.username.trim()}>{form.id ? "Simpan" : "Tambah"}</button>
            {form.id && <button className="btn ghost" type="button" onClick={() => setForm(EMPTY)}>Batal</button>}
          </form>
          {temp && (
            <div className="temp-pw" role="status">
              <div>
                Password sementara untuk <b>{temp.name}</b> (username <b>{temp.username}</b>):
                <code>{temp.password}</code>
                <span className="note">Berikan ke orangnya sekarang. Setelah ditutup, password ini tidak bisa dilihat lagi.</span>
              </div>
              <div className="btns">
                <button className="btn sm" type="button" onClick={copy}>Salin</button>
                <button className="btn ghost sm" type="button" onClick={() => setTemp(null)}>Tutup</button>
              </div>
            </div>
          )}
          {users.loading ? <Loading /> : users.error || !users.data ? <ErrorBox message={users.error ?? ""} onRetry={users.reload} /> : (
            <div className="tw">
              <table className="t">
                <thead><tr><th>Nama</th><th>Username</th><th>Peran</th><th>Status</th><th>Terakhir masuk</th><th /></tr></thead>
                <tbody>
                  {users.data.map((u) => (
                    <tr key={u.id}>
                      <td>{u.name}{u.id === user?.id && <span className="note"> (Anda)</span>}</td>
                      <td>{u.username ?? <span className="note">belum diisi</span>}</td>
                      <td>{ROLE_LABEL[u.role]}</td>
                      <td><StatusPill u={u} /></td>
                      <td className="acc">{u.lastLoginAt ? waktu(u.lastLoginAt) : "—"}</td>
                      <td className="act">
                        <div className="btns" style={{ justifyContent: "flex-end", gap: 14 }}>
                          <button className="linkbtn" disabled={busy} onClick={() => setForm({ id: u.id, name: u.name, username: u.username ?? "", role: u.role })}>Ubah</button>
                          {u.id !== user?.id && <button className="linkbtn" disabled={busy || !u.username} title={u.username ? undefined : "Isi username dulu lewat Ubah"} onClick={() => reset(u)}>Reset password</button>}
                          {u.id !== user?.id && <button className="linkbtn" disabled={busy} onClick={() => toggle(u)}>{u.isActive ? "Nonaktifkan" : "Aktifkan"}</button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        <Panel title="Riwayat perubahan" hint="Setiap tambah, ubah, batal, tutup buku, dan buka kembali. Tidak bisa dihapus dari aplikasi.">
          {audit.loading ? <Loading /> : audit.error || !audit.data ? <ErrorBox message={audit.error ?? ""} onRetry={audit.reload} /> : (
            <div className="tw">
              <table className="t">
                <thead><tr><th>Waktu</th><th>Pengguna</th><th>Aksi</th><th>Tabel</th><th>Data</th></tr></thead>
                <tbody>
                  {audit.data.rows.map((r) => (
                    <tr key={r.id}>
                      <td className="acc">{new Date(r.at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })}</td>
                      <td className="acc">{r.user ?? "—"}</td>
                      <td><Pill tone={r.action === "VOID" || r.action === "REOPEN" ? "bad" : "auto"}>{r.action}</Pill></td>
                      <td className="mono acc">{r.tableName} #{r.recordId}</td>
                      <td>
                        <details>
                          <summary>lihat</summary>
                          <pre>{JSON.stringify({ sebelum: r.before, sesudah: r.after }, null, 1)}</pre>
                        </details>
                      </td>
                    </tr>
                  ))}
                  {!audit.data.rows.length && <tr><td colSpan={5} className="empty-row">Belum ada perubahan tercatat.</td></tr>}
                </tbody>
              </table>
              <div className="pager">
                <span>Halaman {auditPage}</span>
                <div className="btns">
                  <button className="btn ghost sm" disabled={auditPage <= 1} onClick={() => setAuditPage((p) => p - 1)}>Sebelumnya</button>
                  <button className="btn ghost sm" disabled={auditPage * audit.data.pageSize >= audit.data.total} onClick={() => setAuditPage((p) => p + 1)}>Berikutnya</button>
                </div>
              </div>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
