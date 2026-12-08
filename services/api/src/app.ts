import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { config } from "./config.js";
import { errorHandler } from "./lib/http.js";
import { authRouter } from "./routes/auth.js";
import { problemsRouter } from "./routes/problems.js";
import { roomsRouter } from "./routes/rooms.js";
import { meRouter, collegeRouter } from "./routes/me.js";
import { learnRouter } from "./routes/learn.js";
import { pool } from "./db/pool.js";
import { redis } from "./lib/redis.js";

export function createApp() {
  const app = express();
  app.set("trust proxy", 1);
  app.use(helmet());
  // CORS_ORIGIN: the website's address(es), comma-separated; "*" allows any site.
  const origins = config.corsOrigin.split(",").map((o) => o.trim().replace(/\/$/, "")).filter(Boolean);
  app.use(cors({ origin: origins.includes("*") ? true : origins, credentials: true }));
  app.use(express.json({ limit: "200kb" }));
  app.use("/api/auth", rateLimit({ windowMs: 15 * 60 * 1000, limit: 100, standardHeaders: true, legacyHeaders: false }));

  // Cheap liveness check that does not wake the database (used by the keep-awake ping).
  app.get("/api/ping", (_req, res) => { res.json({ ok: true }); });

  app.get("/api/health", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      await redis.ping();
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  // Tells the website where code runs, so it can pick the right engine.
  app.get("/api/config", (_req, res) => {
    res.json({ execution: config.execution, languages: config.execution === "browser" ? ["python", "javascript"] : ["python", "javascript", "cpp", "java"] });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/problems", problemsRouter);
  app.use("/api/rooms", roomsRouter);
  app.use("/api/me", meRouter);
  app.use("/api/college", collegeRouter);
  app.use("/api/learn", learnRouter);
  app.use((_req, res) => res.status(404).json({ error: "Not found" }));
  app.use(errorHandler);
  return app;
}
