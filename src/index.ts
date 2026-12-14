import { Pool } from "pg";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createPgClient } from "./db/database.js";
import { runMigrations } from "./db/migrations.js";
import { createAuthService } from "./services/auth.service.js";
import { createEmailService } from "./services/email.service.js";

async function main() {
  const config = loadConfig();
  const pool = new Pool({
    connectionString: config.databaseUrl,
    max: 15,
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
  });
  const db = createPgClient(pool);

  await runMigrations(db);

  const authService = createAuthService(db, config, createEmailService(config));
  await authService.bootstrapAdmin();

  const runCleanup = async () => {
    try {
      await db.query(`DELETE FROM sessions WHERE expires_at < NOW()`);
      await db.query(`DELETE FROM password_resets WHERE expires_at < NOW() - INTERVAL '7 days'`);
      await db.query(`DELETE FROM click_events WHERE clicked_at < NOW() - INTERVAL '180 days'`);
    } catch (err) {
      console.error("Cleanup job failed:", err);
    }
  };

  await runCleanup();

  // Periodic daily cleanup of expired sessions, used password resets, and >180d click events
  const cleanupTimer = setInterval(runCleanup, 24 * 60 * 60 * 1000);
  cleanupTimer.unref();

  const app = await buildApp({ db, config, logger: true });

  const shutdown = async () => {
    clearInterval(cleanupTimer);
    await app.close();
    await db.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  await app.listen({ port: config.port, host: "0.0.0.0" });
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
