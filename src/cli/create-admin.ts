import { Pool } from "pg";
import { loadConfig } from "../config.js";
import { createPgClient } from "../db/database.js";
import { runMigrations } from "../db/migrations.js";
import { hashPassword } from "../services/auth.service.js";

async function main() {
  const config = loadConfig();
  if (!config.adminPassword) {
    console.error("ADMIN_PASSWORD must be set in environment.");
    process.exit(1);
  }

  const pool = new Pool({ connectionString: config.databaseUrl });
  const db = createPgClient(pool);

  try {
    await runMigrations(db);
    const passwordHash = await hashPassword(config.adminPassword);
    await db.query(
      `INSERT INTO users (email, username, password_hash, role, is_active)
       VALUES ($1, $2, $3, 'admin', TRUE)
       ON CONFLICT DO NOTHING`,
      [config.adminEmail.trim(), config.adminUsername.trim(), passwordHash]
    );
    console.log(`Admin ready: ${config.adminUsername} (${config.adminEmail})`);
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
