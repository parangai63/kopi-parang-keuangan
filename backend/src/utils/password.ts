// Aturan username & password (mengikuti Parang-ops; kode dan akunnya tetap terpisah).
import bcrypt from "bcryptjs";
import { randomBytes, randomInt } from "crypto";

const COST = 12;
export const PASSWORD_MIN = 8;
/** bcrypt hanya membaca 72 byte pertama; lebih dari itu ditolak supaya tidak terpotong diam-diam. */
const PASSWORD_MAX_BYTES = 72;

const COMMON = new Set([
  "12345678", "123456789", "1234567890", "87654321", "password", "password1", "password123", "qwerty123",
  "qwertyuiop", "iloveyou", "parang123", "kopiparang", "kopiparang123", "admin123", "owner123", "kasir123", "bismillah",
]);

export const hashPassword = (password: string) => bcrypt.hash(password, COST);

let dummyHash: Promise<string> | undefined;
/** Tanpa hash tersimpan (username tidak ada) tetap membandingkan dengan hash acak, supaya lama jawaban
 * tidak membocorkan username mana yang terdaftar. */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  const ok = await bcrypt.compare(password, stored ?? (await (dummyHash ??= hashPassword(randomBytes(16).toString("hex")))));
  return ok && Boolean(stored);
}

/** Pesan kesalahan, atau null bila password boleh dipakai. */
export function passwordProblem(password: string, username?: string | null): string | null {
  if (password.length < PASSWORD_MIN) return `Password minimal ${PASSWORD_MIN} karakter.`;
  if (Buffer.byteLength(password) > PASSWORD_MAX_BYTES) return `Password maksimal ${PASSWORD_MAX_BYTES} karakter.`;
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) return "Password ini terlalu mudah ditebak. Pilih yang lain.";
  if (username && lower === username.toLowerCase()) return "Password tidak boleh sama dengan username.";
  return null;
}

/** Password sementara yang mudah dibaca, mis. "kopi-7Hq2-mZ9t" (tanpa karakter mirip seperti 0/O, 1/l/I). */
export function temporaryPassword(): string {
  const alphabet = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const part = () => Array.from({ length: 4 }, () => alphabet[randomInt(alphabet.length)]).join("");
  return `kopi-${part()}-${part()}`;
}

export const normalizeUsername = (raw: unknown) => (typeof raw === "string" ? raw.trim().toLowerCase() : "");

export function usernameProblem(username: string): string | null {
  return /^[a-z0-9._-]{3,30}$/.test(username)
    ? null
    : "Username 3–30 karakter: huruf, angka, titik (.), garis bawah (_), atau tanda hubung (-), tanpa spasi.";
}
