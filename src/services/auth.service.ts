import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { AppConfig } from "../config.js";
import type { DbClient } from "../db/database.js";
import type { EmailService } from "./email.service.js";
import { AppError } from "./error-page.service.js";

const scryptAsync = promisify(scrypt);
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_PASSWORD_LENGTH = 128;
const DUMMY_PASSWORD_HASH =
  "0123456789abcdef0123456789abcdef:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

export interface UserRecord {
  id: string;
  email: string;
  username: string;
  role: "admin" | "user";
  isActive: boolean;
  createdAt: string;
}

export interface InviteRecord {
  id: string;
  email: string;
  note: string | null;
  status: "pending" | "accepted" | "expired" | "revoked";
  expiresAt: string;
  usedAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export function generateToken(): string {
  return randomBytes(32).toString("base64url");
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `${salt}:${derived.toString("hex")}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, "hex");
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  if (keyBuf.length !== derived.length) return false;
  return timingSafeEqual(keyBuf, derived);
}

function mapUserRow(row: Record<string, unknown>): UserRecord {
  return {
    id: String(row.id),
    email: String(row.email),
    username: String(row.username),
    role: row.role === "admin" ? "admin" : "user",
    isActive: Boolean(row.is_active),
    createdAt: String(row.created_at),
  };
}

export function createAuthService(db: DbClient, config: AppConfig, emailService: EmailService) {
  async function createSessionForUser(userId: string): Promise<{ token: string; expiresAt: Date }> {
    const token = generateToken();
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
    await db.query(
      `INSERT INTO sessions (id, user_id, expires_at) VALUES ($1, $2, $3)`,
      [tokenHash, userId, expiresAt.toISOString()]
    );
    return { token, expiresAt };
  }

  return {
    async bootstrapAdmin(): Promise<void> {
      if (!config.adminPassword) return;
      const existing = await db.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM users`);
      if (Number(existing.rows[0]?.count || 0) > 0) return;

      const passwordHash = await hashPassword(config.adminPassword);
      await db.query(
        `INSERT INTO users (email, username, password_hash, role, is_active)
         VALUES ($1, $2, $3, 'admin', TRUE)
         ON CONFLICT DO NOTHING`,
        [config.adminEmail.trim(), config.adminUsername.trim(), passwordHash]
      );
    },

    async getSessionUser(rawToken: string | undefined): Promise<UserRecord | null> {
      if (!rawToken) return null;
      const tokenHash = hashToken(rawToken);
      const res = await db.query(
        `SELECT u.id, u.email, u.username, u.role, u.is_active, u.created_at, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.id = $1`,
        [tokenHash]
      );
      const row = res.rows[0];
      if (!row) return null;

      if (new Date(String(row.expires_at)).getTime() <= Date.now()) {
        await db.query(`DELETE FROM sessions WHERE id = $1`, [tokenHash]);
        return null;
      }

      if (!row.is_active) {
        return null;
      }

      return mapUserRow(row);
    },

    async login(identifier: string, password: string, previousSessionToken?: string) {
      const trimmed = identifier.trim();
      if (!trimmed || !password) {
        throw new AppError(400, "Podaj login lub e-mail oraz hasło.");
      }
      if (password.length > MAX_PASSWORD_LENGTH) {
        throw new AppError(401, "Nieprawidłowy login lub hasło.");
      }

      const res = await db.query(
        `SELECT id, email, username, password_hash, role, is_active, created_at
         FROM users
         WHERE LOWER(email) = LOWER($1) OR LOWER(username) = LOWER($1)
         LIMIT 1`,
        [trimmed]
      );
      const row = res.rows[0];
      if (!row) {
        await verifyPassword(password, DUMMY_PASSWORD_HASH);
        throw new AppError(401, "Nieprawidłowy login lub hasło.");
      }

      const valid = await verifyPassword(password, String(row.password_hash));
      if (!valid) {
        throw new AppError(401, "Nieprawidłowy login lub hasło.");
      }

      if (!row.is_active) {
        throw new AppError(423, "To konto zostało zablokowane przez administratora.");
      }

      if (previousSessionToken) {
        await db.query(`DELETE FROM sessions WHERE id = $1`, [hashToken(previousSessionToken)]);
      }

      const user = mapUserRow(row);
      const session = await createSessionForUser(user.id);
      return { user, session };
    },

    async logout(rawToken: string | undefined): Promise<void> {
      if (!rawToken) return;
      await db.query(`DELETE FROM sessions WHERE id = $1`, [hashToken(rawToken)]);
    },

    async listInvites(): Promise<InviteRecord[]> {
      const res = await db.query(
        `SELECT id, email, note, expires_at, used_at, revoked_at, created_at
         FROM invites
         ORDER BY created_at DESC`
      );
      const now = Date.now();
      return res.rows.map((r) => {
        let status: InviteRecord["status"] = "pending";
        if (r.used_at) status = "accepted";
        else if (r.revoked_at) status = "revoked";
        else if (new Date(String(r.expires_at)).getTime() <= now) status = "expired";

        return {
          id: String(r.id),
          email: String(r.email),
          note: r.note ? String(r.note) : null,
          status,
          expiresAt: String(r.expires_at),
          usedAt: r.used_at ? String(r.used_at) : null,
          revokedAt: r.revoked_at ? String(r.revoked_at) : null,
          createdAt: String(r.created_at),
        };
      });
    },

    async createInvite(adminId: string, rawEmail: string, note?: string): Promise<InviteRecord> {
      const email = rawEmail.trim();
      if (!EMAIL_RE.test(email)) {
        throw new AppError(400, "Podaj poprawny adres e-mail.");
      }

      const existingUser = await db.query(
        `SELECT id FROM users WHERE LOWER(email) = LOWER($1)`,
        [email]
      );
      if (existingUser.rows.length > 0) {
        throw new AppError(409, "Użytkownik z tym adresem e-mail już istnieje.");
      }

      const rawToken = generateToken();
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + config.inviteTtlDays * 24 * 60 * 60 * 1000);

      const inviteId = await db.transaction(async (tx) => {
        await tx.query(
          `UPDATE invites SET revoked_at = NOW()
           WHERE LOWER(email) = LOWER($1) AND used_at IS NULL AND revoked_at IS NULL`,
          [email]
        );
        const inserted = await tx.query<{ id: string }>(
          `INSERT INTO invites (email, token_hash, note, created_by, expires_at)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING id`,
          [email, tokenHash, note?.trim() || null, adminId, expiresAt.toISOString()]
        );
        return String(inserted.rows[0].id);
      });

      const inviteUrl = `${config.publicBaseUrl}/_invite/${rawToken}`;
      try {
        const sent = await emailService.sendInvite({
          to: email,
          inviteUrl,
          expiresDays: config.inviteTtlDays,
        });
        await db.query(`UPDATE invites SET resend_message_id = $1 WHERE id = $2`, [sent.id, inviteId]);
      } catch (err) {
        await db.query(`UPDATE invites SET revoked_at = NOW() WHERE id = $1`, [inviteId]);
        throw err;
      }

      return {
        id: inviteId,
        email,
        note: note?.trim() || null,
        status: "pending",
        expiresAt: expiresAt.toISOString(),
        usedAt: null,
        revokedAt: null,
        createdAt: new Date().toISOString(),
      };
    },

    async resendInvite(inviteId: string, adminId: string): Promise<InviteRecord> {
      const existing = await db.query(
        `SELECT id, email, note, used_at FROM invites WHERE id = $1`,
        [inviteId]
      );
      const row = existing.rows[0];
      if (!row) throw new AppError(404, "Nie znaleziono zaproszenia.");
      if (row.used_at) throw new AppError(410, "To zaproszenie zostało już wykorzystane.");

      return this.createInvite(adminId, String(row.email), row.note ? String(row.note) : undefined);
    },

    async revokeInvite(inviteId: string): Promise<void> {
      const res = await db.query(
        `UPDATE invites SET revoked_at = NOW()
         WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL
         RETURNING id`,
        [inviteId]
      );
      if (res.rows.length === 0) {
        throw new AppError(404, "Nie znaleziono aktywnego zaproszenia.");
      }
    },

    async validateInviteToken(rawToken: string): Promise<{ email: string; expiresAt: string }> {
      const res = await db.query(
        `SELECT email, expires_at, used_at, revoked_at FROM invites WHERE token_hash = $1`,
        [hashToken(rawToken)]
      );
      const row = res.rows[0];
      if (!row || row.used_at || row.revoked_at || new Date(String(row.expires_at)).getTime() <= Date.now()) {
        throw new AppError(410, "Zaproszenie wygasło, zostało anulowane lub zużyte.");
      }
      return {
        email: String(row.email),
        expiresAt: String(row.expires_at),
      };
    },

    async registerWithInvite(params: {
      token: string;
      username: string;
      password: string;
      confirmPassword: string;
    }) {
      const username = params.username.trim();
      if (!USERNAME_RE.test(username)) {
        throw new AppError(400, "Username musi mieć 3-32 znaki (litery, cyfry, ., _, -).");
      }
      if (params.password.length < 10) {
        throw new AppError(422, "Hasło musi mieć co najmniej 10 znaków.");
      }
      if (params.password.length > MAX_PASSWORD_LENGTH) {
        throw new AppError(422, `Hasło może mieć maksymalnie ${MAX_PASSWORD_LENGTH} znaków.`);
      }
      if (params.password !== params.confirmPassword) {
        throw new AppError(422, "Wpisane hasła nie są identyczne.");
      }

      const tokenHash = hashToken(params.token);
      const passwordHash = await hashPassword(params.password);

      const user = await db.transaction(async (tx) => {
        const invRes = await tx.query(
          `SELECT id, email, expires_at, used_at, revoked_at
           FROM invites WHERE token_hash = $1`,
          [tokenHash]
        );
        const inv = invRes.rows[0];
        if (!inv || inv.used_at || inv.revoked_at || new Date(String(inv.expires_at)).getTime() <= Date.now()) {
          throw new AppError(410, "Zaproszenie wygasło, zostało anulowane lub zużyte.");
        }

        const dupUser = await tx.query(
          `SELECT id FROM users WHERE LOWER(username) = LOWER($1) OR LOWER(email) = LOWER($2)`,
          [username, String(inv.email)]
        );
        if (dupUser.rows.length > 0) {
          throw new AppError(409, "Wybrany username lub adres e-mail jest już zajęty.");
        }

        const created = await tx.query(
          `INSERT INTO users (email, username, password_hash, role, is_active)
           VALUES ($1, $2, $3, 'user', TRUE)
           RETURNING id, email, username, role, is_active, created_at`,
          [String(inv.email), username, passwordHash]
        );
        const newUser = mapUserRow(created.rows[0]);

        await tx.query(
          `UPDATE invites SET used_at = NOW(), used_by = $1 WHERE id = $2`,
          [newUser.id, String(inv.id)]
        );

        return newUser;
      });

      const session = await createSessionForUser(user.id);
      return { user, session };
    },

    async requestPasswordReset(rawEmail: string): Promise<void> {
      const email = rawEmail.trim();
      if (!EMAIL_RE.test(email)) return;

      const res = await db.query(
        `SELECT id, email, is_active FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1`,
        [email]
      );
      const user = res.rows[0];
      if (!user || !user.is_active) return;

      const cooldownCutoff = new Date(Date.now() - config.passwordResetCooldownMinutes * 60 * 1000);
      const recent = await db.query(
        `SELECT id FROM password_resets
         WHERE user_id = $1 AND created_at > $2
         LIMIT 1`,
        [String(user.id), cooldownCutoff.toISOString()]
      );
      if (recent.rows.length > 0) return;

      const rawToken = generateToken();
      const tokenHash = hashToken(rawToken);
      const expiresAt = new Date(Date.now() + config.passwordResetTtlMinutes * 60 * 1000);

      const resetId = await db.transaction(async (tx) => {
        await tx.query(
          `UPDATE password_resets SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL`,
          [String(user.id)]
        );
        const inserted = await tx.query<{ id: string }>(
          `INSERT INTO password_resets (user_id, token_hash, expires_at)
           VALUES ($1, $2, $3)
           RETURNING id`,
          [String(user.id), tokenHash, expiresAt.toISOString()]
        );
        return String(inserted.rows[0].id);
      });

      const resetUrl = `${config.publicBaseUrl}/_reset-password/${rawToken}`;
      try {
        const sent = await emailService.sendPasswordReset({
          to: String(user.email),
          resetUrl,
          expiresMinutes: config.passwordResetTtlMinutes,
        });
        await db.query(`UPDATE password_resets SET resend_message_id = $1 WHERE id = $2`, [
          sent.id,
          resetId,
        ]);
      } catch (err) {
        await db.query(`DELETE FROM password_resets WHERE id = $1`, [resetId]);
        console.error("Password reset email delivery failed:", err);
      }
    },

    async resetPassword(params: {
      token: string;
      password: string;
      confirmPassword: string;
    }): Promise<void> {
      if (params.password.length < 10) {
        throw new AppError(422, "Hasło musi mieć co najmniej 10 znaków.");
      }
      if (params.password.length > MAX_PASSWORD_LENGTH) {
        throw new AppError(422, `Hasło może mieć maksymalnie ${MAX_PASSWORD_LENGTH} znaków.`);
      }
      if (params.password !== params.confirmPassword) {
        throw new AppError(422, "Wpisane hasła nie są identyczne.");
      }

      const tokenHash = hashToken(params.token);
      const passwordHash = await hashPassword(params.password);

      await db.transaction(async (tx) => {
        const res = await tx.query<{ id: string; user_id: string }>(
          `UPDATE password_resets
           SET used_at = NOW()
           WHERE token_hash = $1 AND used_at IS NULL AND expires_at > NOW()
           RETURNING id, user_id`,
          [tokenHash]
        );
        const row = res.rows[0];
        if (!row) {
          throw new AppError(410, "Link resetu hasła wygasł lub został już zużyty.");
        }

        const userId = String(row.user_id);
        await tx.query(`UPDATE users SET password_hash = $1 WHERE id = $2`, [passwordHash, userId]);
        await tx.query(`UPDATE password_resets SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL`, [
          userId,
        ]);
        await tx.query(`DELETE FROM sessions WHERE user_id = $1`, [userId]);
      });
    },

    async listUsers() {
      const res = await db.query(
        `SELECT u.id, u.email, u.username, u.role, u.is_active, u.created_at,
                (SELECT COUNT(*) FROM links l WHERE l.owner_id = u.id)::int AS link_count
         FROM users u
         ORDER BY u.created_at DESC`
      );
      return res.rows.map((r) => ({
        ...mapUserRow(r),
        linkCount: Number(r.link_count || 0),
      }));
    },

    async setUserStatus(params: {
      targetUserId: string;
      actorUserId: string;
      isActive: boolean;
      linkAction?: "keep" | "disable" | "delete";
      reason?: string;
    }): Promise<void> {
      if (params.targetUserId === params.actorUserId && !params.isActive) {
        throw new AppError(400, "Nie możesz zablokować własnego konta administratora.");
      }

      const target = await db.transaction(async (tx) => {
        const updated = await tx.query<{ id: string; email: string; username: string }>(
          `UPDATE users SET is_active = $1 WHERE id = $2 RETURNING id, email, username`,
          [params.isActive, params.targetUserId]
        );
        if (updated.rows.length === 0) {
          throw new AppError(404, "Nie znaleziono użytkownika.");
        }

        if (!params.isActive) {
          await tx.query(`DELETE FROM sessions WHERE user_id = $1`, [params.targetUserId]);
          if (params.linkAction === "disable") {
            await tx.query(
              `UPDATE links SET is_disabled = TRUE, disabled_status = 410, updated_at = NOW() WHERE owner_id = $1`,
              [params.targetUserId]
            );
          } else if (params.linkAction === "delete") {
            await tx.query(`DELETE FROM links WHERE owner_id = $1`, [params.targetUserId]);
          }
        }
        return updated.rows[0];
      });

      if (!params.isActive) {
        try {
          await emailService.sendAccountBlocked({
            to: String(target.email),
            username: String(target.username),
            reason: params.reason,
          });
        } catch {
          // Do not fail account suspension if email delivery fails
        }
      } else {
        try {
          await emailService.sendAccountUnblocked({
            to: String(target.email),
            username: String(target.username),
          });
        } catch {
          // Do not fail account reactivation if email delivery fails
        }
      }
    },

    async deleteUser(params: {
      targetUserId: string;
      actorUserId: string;
      deleteLinks: boolean;
    }): Promise<void> {
      if (params.targetUserId === params.actorUserId) {
        throw new AppError(400, "Nie możesz usunąć własnego konta administratora.");
      }

      await db.transaction(async (tx) => {
        if (params.deleteLinks) {
          await tx.query(`DELETE FROM links WHERE owner_id = $1`, [params.targetUserId]);
        }
        const del = await tx.query(`DELETE FROM users WHERE id = $1 RETURNING id`, [params.targetUserId]);
        if (del.rows.length === 0) {
          throw new AppError(404, "Nie znaleziono użytkownika.");
        }
      });
    },
  };
}
