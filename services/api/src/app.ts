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
  app.use(cors({ origin: config.corsOrigin.split(","), credentials: true }));
  app.use(express.json({ limit: "200kb" }));
  app.use("/api/auth", rateLimit({ windowMs: 15 * 60 * 1000, limit: 100, standardHeaders: true, legacyHeaders: false }));

  app.get("/api/health", async (_req, res) => {
    try {
      await pool.query("SELECT 1");
      await redis.ping();
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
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
