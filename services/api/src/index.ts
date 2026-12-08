import { createApp } from "./app.js";
import { config } from "./config.js";
import { seed } from "./db/seed.js";
import { startResultSubscriber, expireStaleRuns } from "./lib/runs.js";
import { getProvider } from "./lib/ai.js";

async function main() {
  await seed(); // creates tables and loads problems (idempotent)
  startResultSubscriber();
  setInterval(() => expireStaleRuns().catch(() => {}), 5000);
  createApp().listen(config.port, () => {
    console.log(`API listening on :${config.port} (AI provider: ${getProvider().name})`);
  });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
