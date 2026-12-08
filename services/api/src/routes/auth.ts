import { Router } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { query } from "../db/pool.js";
import { ah, HttpError } from "../lib/http.js";
import { requireAuth, signToken } from "../lib/auth.js";
import { config } from "../config.js";

export const authRouter = Router();

const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(8).max(100),
  college: z.string().trim().max(120).optional(),
});

authRouter.post("/register", ah(async (req, res) => {
  const body = registerSchema.parse(req.body);
  const exists = await query("SELECT 1 FROM users WHERE email=$1", [body.email]);
  if (exists.rowCount) throw new HttpError(409, "An account with this email already exists");
  let collegeId: string | null = null;
  if (body.college) {
    const c = await query(
      `INSERT INTO colleges (name) VALUES ($1) ON CONFLICT (name) DO UPDATE SET name=EXCLUDED.name RETURNING id`,
      [body.college],
    );
    collegeId = c.rows[0].id;
  }
  const hash = await bcrypt.hash(body.password, 10);
  const { rows } = await query(
    `INSERT INTO users (name, email, password_hash, college_id, role) VALUES ($1,$2,$3,$4,$5) RETURNING id, name, email, role`,
    [body.name, body.email, hash, collegeId, config.coordinatorEmails.includes(body.email) ? "coordinator" : "candidate"],
  );
  res.status(201).json({ token: signToken(rows[0]), user: rows[0] });
}));

const loginSchema = z.object({ email: z.string().trim().toLowerCase().email(), password: z.string().min(1) });

authRouter.post("/login", ah(async (req, res) => {
  const body = loginSchema.parse(req.body);
  const { rows } = await query("SELECT id, name, email, role, password_hash FROM users WHERE email=$1", [body.email]);
  // Same message for unknown email and wrong password, so attackers cannot probe for accounts.
  if (!rows.length || !(await bcrypt.compare(body.password, rows[0].password_hash))) {
    throw new HttpError(401, "Wrong email or password");
  }
  const { password_hash: _ignored, ...user } = rows[0];
  res.json({ token: signToken(user), user });
}));

authRouter.get("/me", requireAuth, ah(async (req, res) => {
  const { rows } = await query(
    `SELECT u.id, u.name, u.email, u.role, c.name AS college FROM users u LEFT JOIN colleges c ON c.id=u.college_id WHERE u.id=$1`,
    [req.user!.id],
  );
  if (!rows.length) throw new HttpError(404, "User not found");
  res.json({ user: rows[0] });
}));
