import { newDb } from "pg-mem";
import type { QueryResult, QueryResultRow } from "pg";
import { buildApp } from "../src/app.js";
import { loadConfig, type AppConfig } from "../src/config.js";
import type { DbClient, DbExecutor } from "../src/db/database.js";
import { runMigrations } from "../src/db/migrations.js";
import { createAuthService } from "../src/services/auth.service.js";
import type { EmailService } from "../src/services/email.service.js";

export interface SentEmail {
  type: "invite" | "reset" | "blocked" | "unblocked";
  to: string;
  url: string;
  reason?: string;
}

export async function createTestHarness(overrides: Partial<AppConfig> = {}) {
  const mem = newDb();
  const { Pool } = mem.adapters.createPg();
  const pool = new Pool();

  const db: DbClient = {
    query<T extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) {
      return pool.query(text, params) as Promise<QueryResult<T>>;
    },
    async transaction<T>(fn: (tx: DbExecutor) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn({
          query: <R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) =>
            client.query(text, params) as Promise<QueryResult<R>>,
        });
        await client.query("COMMIT");
        return result;
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };

  await runMigrations(db);

  const config: AppConfig = {
    ...loadConfig({
      PUBLIC_BASE_URL: "https://go.k3ix.tech",
      TRUSTED_LAN_CIDRS: "192.168.100.0/24",
      EXCLUDED_IPS: "192.168.100.201",
      COOKIE_SECURE: "false",
      ADMIN_EMAIL: "admin@k3ix.tech",
      ADMIN_USERNAME: "admin",
      ADMIN_PASSWORD: "AdminSuperPassword123!",
      RESEND_API_KEY: "test_key",
    }),
    ...overrides,
  };

  const sentEmails: SentEmail[] = [];
  const emailService: EmailService = {
    async sendInvite({ to, inviteUrl }) {
      sentEmails.push({ type: "invite", to, url: inviteUrl });
      return { id: `msg_${sentEmails.length}` };
    },
    async sendPasswordReset({ to, resetUrl }) {
      sentEmails.push({ type: "reset", to, url: resetUrl });
      return { id: `msg_${sentEmails.length}` };
    },
    async sendAccountBlocked({ to, reason }) {
      sentEmails.push({ type: "blocked", to, url: "", reason });
      return { id: `msg_${sentEmails.length}` };
    },
    async sendAccountUnblocked({ to }) {
      sentEmails.push({ type: "unblocked", to, url: "" });
      return { id: `msg_${sentEmails.length}` };
    },
  };

  const authService = createAuthService(db, config, emailService);
  await authService.bootstrapAdmin();

  const app = await buildApp({ db, config, emailService });

  return { app, db, config, sentEmails };
}

export function extractSessionCookie(setCookieHeader: string | string[] | undefined): string {
  const arr = Array.isArray(setCookieHeader) ? setCookieHeader : setCookieHeader ? [setCookieHeader] : [];
  const found = arr.find((c) => c.startsWith("k3ix_session="));
  return found ? found.split(";")[0] : "";
}
