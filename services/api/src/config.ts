import "dotenv/config";

function required(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (!v) throw new Error(`Missing environment variable ${name}`);
  return v;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required("DATABASE_URL", "postgres://codearena:codearena@localhost:5432/codearena"),
  // Optional. Without Redis the API keeps rate limits and game state in memory (single server).
  redisUrl: process.env.REDIS_URL || undefined,
  // Where code runs: "runner" = Go workers + Docker sandboxes (needs Redis),
  // "browser" = in the user's own browser (free hosting, no Docker needed).
  execution: (process.env.EXECUTION ?? (process.env.REDIS_URL ? "runner" : "browser")) as "runner" | "browser",
  jwtSecret: required("JWT_SECRET", process.env.NODE_ENV === "production" ? undefined : "dev-secret-change-me"),
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:3000",
  // AI provider: "anthropic", "openai" or "mock" (no key needed, for local dev and tests)
  aiProvider: (process.env.AI_PROVIDER ?? "mock") as "anthropic" | "openai" | "mock",
  anthropicKey: process.env.ANTHROPIC_API_KEY ?? "",
  // LLM router: a fast model for live chat and hints, the most capable model for grading.
  anthropicFastModel: process.env.ANTHROPIC_FAST_MODEL ?? "claude-haiku-5-5",
  anthropicSmartModel: process.env.ANTHROPIC_SMART_MODEL ?? "claude-opus-5-5",
  openaiKey: process.env.OPENAI_API_KEY ?? "",
  openaiFastModel: process.env.OPENAI_FAST_MODEL ?? "gpt-6.2-astra",
  openaiSmartModel: process.env.OPENAI_SMART_MODEL ?? "gpt-6.2-sol",
  aiDailyLimitPerUser: Number(process.env.AI_DAILY_LIMIT ?? 60),
  // Emails that become placement-cell coordinators when they sign up (comma-separated).
  coordinatorEmails: (process.env.COORDINATOR_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean),
  runTimeoutMs: Number(process.env.RUN_RESULT_TIMEOUT_MS ?? (process.env.REDIS_URL ? 20000 : 120000)),
};
