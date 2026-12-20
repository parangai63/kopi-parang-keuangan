import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import { authRoutes, apiRoutes, integrationRoutes } from "./routes";
import { errorMiddleware } from "./utils/httpError";
import { fiscalYearMiddleware } from "./utils/fiscalContext";

const app = express();

// Sesi memakai cookie, jadi CORS harus menyebut origin frontend secara eksplisit.
const origins = (process.env.KPK_CORS_ORIGIN ?? "http://localhost:5174")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);
app.use(cors({ origin: origins, credentials: true }));
// Foto nota (data URL, dikecilkan di browser) bisa sampai ±3 MB; batas Vercel 4,5 MB per permintaan.
app.use(express.json({ limit: "4mb" }));
app.use(cookieParser());
app.use(fiscalYearMiddleware);

app.get("/health", (_req, res) => {
  res.json({ status: "ok", service: "kopi-parang-keuangan-backend" });
});

app.use("/api/auth", authRoutes);
// Harus sebelum /api: apiRoutes mewajibkan login untuk semua yang lewat.
app.use("/api/integration", integrationRoutes);
app.use("/api", apiRoutes);

// Fallback 404
app.use((_req, res) => {
  res.status(404).json({ message: "Route not found" });
});

app.use(errorMiddleware);

export default app;
