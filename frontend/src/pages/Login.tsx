import { FormEvent, ReactNode, useState } from "react";
import { authApi } from "../api";
import { useAuth } from "../context/AuthContext";
import { ChangePasswordForm } from "../components/ChangePassword";
import PasswordInput from "../components/PasswordInput";
import { Field, Panel } from "../components/ui";

function LoginLayout({ children }: { children: ReactNode }) {
  return (
    <div className="login">
      <div className="login-card">
        <div className="brand">
          <div className="mark" aria-hidden="true">
            <img src="/logo-parang.png" alt="" className="mark-img" />
          </div>
          <div>
            <b>Kopi Parang</b>
            <span>Keuangan · omzet, jurnal, aset, pajak, laporan</span>
          </div>
        </div>
        {children}
        <p className="note" style={{ textAlign: "center", margin: 0 }}>Aplikasi terpisah dari Parang-ops dan Majoo. Akunnya juga terpisah.</p>
      </div>
    </div>
  );
}

/** Semua peran masuk dengan username + password. Username diketik, bukan dipilih, supaya layar ini tidak
 * memperlihatkan siapa saja yang punya akun. */
export default function LoginPage() {
  const { setUser } = useAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState<string | null>(null); // null = server belum meminta kode 2FA
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!username.trim() || !password) return setErr("Isi username dan password dulu.");
    setErr("");
    setBusy(true);
    try {
      const r = await authApi.login(username.trim(), password, totp ?? undefined);
      if (r.user) setUser(r.user);
      else setTotp("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Gagal masuk.");
      if (totp === null) setPassword("");
      else setTotp("");
    } finally {
      setBusy(false);
    }
  }

  return (
    <LoginLayout>
      <Panel title="Masuk" hint="Pakai username dan password Anda.">
        <form className="f" onSubmit={submit}>
          <Field label="Username">
            <input
              autoFocus
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </Field>
          <PasswordInput label="Password" value={password} onChange={setPassword} autoComplete="current-password" />
          {totp !== null && (
            <Field label="Kode verifikasi 6 digit">
              <input autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={totp} onChange={(e) => setTotp(e.target.value.replace(/\D/g, ""))} />
            </Field>
          )}
          {err && <div role="alert" className="err">{err}</div>}
          <div className="btns">
            <button className="btn" type="submit" disabled={busy}>{busy ? "Memeriksa…" : "Masuk"}</button>
          </div>
        </form>
        <p className="note" style={{ margin: "14px 0 0" }}>Lupa password atau belum punya akun? Hubungi owner.</p>
      </Panel>
    </LoginLayout>
  );
}

/** Setelah masuk dengan password sementara. Server menolak semua data sampai password diganti. */
export function ForcedPasswordChange() {
  const { user, logout } = useAuth();
  return (
    <LoginLayout>
      <Panel title="Buat password Anda sendiri" hint={`Halo ${user?.name}, Anda masuk dengan password sementara. Ganti dulu dengan password yang hanya Anda yang tahu.`}>
        <ChangePasswordForm forced onCancel={logout} />
      </Panel>
    </LoginLayout>
  );
}
