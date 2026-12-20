import { createHash, timingSafeEqual } from "crypto";
import { NextFunction, Request, Response } from "express";

/** Kunci yang lebih pendek dianggap belum diisi: kunci pendek bisa ditebak. */
export const MIN_INTEGRATION_KEY_LENGTH = 32;

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Dibandingkan dengan waktu tetap, supaya lama jawaban tidak membocorkan isi kunci. */
export function keysMatch(given: string, expected: string): boolean {
  return timingSafeEqual(digest(given), digest(expected));
}

/**
 * Akses server-ke-server dari Parang-ops, pengganti login (keputusan 20 Des 2026). Parang-ops mengirim
 * `X-Integration-Key: <KPK_INTEGRATION_KEY>`. Bila variabel itu belum diisi, integrasi mati dan semua permintaan ditolak.
 */
export function requireIntegrationKey(req: Request, res: Response, next: NextFunction) {
  const expected = process.env.KPK_INTEGRATION_KEY ?? "";
  if (expected.length < MIN_INTEGRATION_KEY_LENGTH) {
    return res.status(503).json({ message: "Integrasi dengan Parang-ops belum diaktifkan di Keuangan." });
  }
  const given = req.get("X-Integration-Key");
  if (!given || !keysMatch(given, expected)) {
    return res.status(401).json({ message: "Kunci integrasi salah." });
  }
  next();
}
