import { FormEvent, useEffect, useRef, useState } from "react";
import { authApi } from "../api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import PasswordInput from "./PasswordInput";

const MIN = 8; // aturan lengkap (password umum, sama dengan username) dicek server

/** forced = password sementara dari owner, wajib diganti sebelum membuka aplikasi. */
export function ChangePasswordForm({ forced, onDone, onCancel }: { forced?: boolean; onDone?: () => void; onCancel: () => void }) {
  const { setUser } = useAuth();
  const toast = useToast();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!current) return setErr(forced ? "Ketik password sementara dari owner." : "Ketik password saat ini.");
    if (next.length < MIN) return setErr(`Password baru minimal ${MIN} karakter.`);
    if (next !== repeat) return setErr("Ulangi password baru dengan sama persis.");
    setErr("");
    setBusy(true);
    try {
      const { user } = await authApi.changePassword(current, next);
      toast("Password diganti. Perangkat lain yang memakai akun ini sudah keluar.");
      onDone?.();
      setUser(user);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Gagal mengganti password.");
      setBusy(false);
    }
  }

  return (
    <form className="f" onSubmit={submit}>
      <PasswordInput label={forced ? "Password sementara" : "Password saat ini"} value={current} onChange={setCurrent} autoComplete="current-password" autoFocus disabled={busy} />
      <PasswordInput label={`Password baru (minimal ${MIN} karakter)`} value={next} onChange={setNext} autoComplete="new-password" disabled={busy} />
      <PasswordInput label="Ulangi password baru" value={repeat} onChange={setRepeat} autoComplete="new-password" disabled={busy} />
      {err && <div role="alert" className="err">{err}</div>}
      <div className="btns">
        <button className="btn" type="submit" disabled={busy}>{busy ? "Menyimpan…" : "Simpan password"}</button>
        <button className="btn ghost" type="button" disabled={busy} onClick={onCancel}>{forced ? "Keluar" : "Batal"}</button>
      </div>
    </form>
  );
}

/** Ganti password sendiri, dibuka dari header halaman. */
export function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className="dlg" onClose={onClose} aria-labelledby="dlg-password">
      <h2 id="dlg-password">Ganti password</h2>
      <ChangePasswordForm onDone={onClose} onCancel={onClose} />
    </dialog>
  );
}
