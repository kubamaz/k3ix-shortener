import { randomInt } from "node:crypto";
import type { AppConfig } from "../config.js";
import type { DbClient } from "../db/database.js";
import { AppError } from "./error-page.service.js";
import type { UserRecord } from "./auth.service.js";

const RANDOM_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
const RESERVED_SLUGS = new Set([
  "favicon.ico",
  "robots.txt",
  "sitemap.xml",
  "admin",
  "login",
  "logout",
  "register",
  "invite",
  "reset",
  "reset-password",
  "forgot-password",
  "api",
  "health",
  "panel",
  "dashboard",
  "error",
  "assets",
  "static",
  "well-known",
]);
const PREVIEW_BOT_RE =
  /(facebookexternalhit|facebot|discordbot|whatsapp|telegrambot|slackbot|twitterbot|linkedinbot|skypeuripreview|vkshare|applebot)/i;

export interface LinkRecord {
  id: string;
  slug: string;
  shortUrl: string;
  targetUrl: string;
  ownerId: string | null;
  ownerLabel: string;
  createdIp: string | null;
  createdVia: "account" | "lan";
  clickCount: number;
  maxClicks: number | null;
  expiresAt: string | null;
  isDisabled: boolean;
  disabledStatus: 410 | 451;
  lastClickedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export function isPreviewBot(userAgent: string | undefined): boolean {
  if (!userAgent) return false;
  return PREVIEW_BOT_RE.test(userAgent);
}

function detectDeviceType(userAgent: string | undefined): string {
  if (!userAgent) return "other";
  if (isPreviewBot(userAgent)) return "bot";
  if (/mobile|android|iphone|ipad/i.test(userAgent)) return "mobile";
  return "desktop";
}

function sanitizeReferrer(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    return new URL(raw).host;
  } catch {
    return null;
  }
}

export function generateRandomSlug(length = 6): string {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += RANDOM_ALPHABET[randomInt(RANDOM_ALPHABET.length)];
  }
  return out;
}

export function createLinkService(db: DbClient, config: AppConfig) {
  function validateTargetUrl(rawUrl: string): string {
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > 2048) {
      throw new AppError(400, "Adres URL jest wymagany i może mieć maksymalnie 2048 znaków.");
    }
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new AppError(400, "Podaj poprawny adres URL (http:// lub https://).");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new AppError(400, "Dozwolone są wyłącznie protokoły http:// oraz https://.");
    }
    const normalizedHost = parsed.host.toLowerCase().replace(/\.+$/, "");
    if (normalizedHost === config.publicHost) {
      throw new AppError(422, "Nie można skracać adresu prowadzącego bezpośrednio do go.k3ix.tech.");
    }
    return parsed.toString();
  }

  function validateCustomSlug(rawSlug: string, isAdmin: boolean): string {
    const slug = rawSlug.trim();
    if (slug.startsWith("_") || RESERVED_SLUGS.has(slug.toLowerCase())) {
      throw new AppError(400, "Ten alias jest zarezerwowany przez system.");
    }
    const pattern = isAdmin ? /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/ : /^[a-zA-Z0-9][a-zA-Z0-9_-]{2,63}$/;
    if (!pattern.test(slug)) {
      throw new AppError(
        400,
        isAdmin
          ? "Alias może mieć 1-64 znaki (litery, cyfry, - i _)."
          : "Alias musi mieć min. 3 znaki (litery, cyfry, - i _)."
      );
    }
    return slug;
  }

  function parseExpiry(expiresPreset?: string, customExpiresAt?: string): string | null {
    if (customExpiresAt) {
      const dt = new Date(customExpiresAt);
      if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
        throw new AppError(422, "Data wygaśnięcia musi znajdować się w przyszłości.");
      }
      return dt.toISOString();
    }
    if (!expiresPreset) return null;

    const hoursMap: Record<string, number> = {
      "24h": 24,
      "7d": 7 * 24,
      "30d": 30 * 24,
    };
    const hours = hoursMap[expiresPreset];
    if (!hours) {
      throw new AppError(400, "Nieobsługiwany preset ważności.");
    }
    return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
  }

  function mapLinkRow(r: Record<string, unknown>): LinkRecord {
    const slug = String(r.slug);
    const ownerUsername = r.owner_username ? String(r.owner_username) : null;
    const createdIp = r.created_ip ? String(r.created_ip) : null;
    return {
      id: String(r.id),
      slug,
      shortUrl: `${config.publicBaseUrl}/${slug}`,
      targetUrl: String(r.target_url),
      ownerId: r.owner_id ? String(r.owner_id) : null,
      ownerLabel: ownerUsername || (createdIp ? `LAN (${createdIp})` : "LAN Guest"),
      createdIp,
      createdVia: r.created_via === "lan" ? "lan" : "account",
      clickCount: Number(r.click_count || 0),
      maxClicks: r.max_clicks !== null && r.max_clicks !== undefined ? Number(r.max_clicks) : null,
      expiresAt: r.expires_at ? String(r.expires_at) : null,
      isDisabled: Boolean(r.is_disabled),
      disabledStatus: Number(r.disabled_status) === 451 ? 451 : 410,
      lastClickedAt: r.last_clicked_at ? String(r.last_clicked_at) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  async function assertAccess(linkId: string, user: UserRecord | null, isLan: boolean, clientIp: string) {
    const res = await db.query(
      `SELECT l.*, u.username AS owner_username
       FROM links l
       LEFT JOIN users u ON u.id = l.owner_id
       WHERE l.id = $1`,
      [linkId]
    );
    const row = res.rows[0];
    if (!row) {
      throw new AppError(404, "Nie znaleziono linku.");
    }
    const link = mapLinkRow(row);
    if (user?.role === "admin") return link;
    if (user && link.ownerId === user.id) return link;
    if (!user && isLan && link.ownerId === null && link.createdIp === clientIp) return link;
    throw new AppError(403, "Nie masz uprawnień do tego linku.");
  }

  return {
    async createLink(params: {
      targetUrl: string;
      customSlug?: string;
      expiresPreset?: string;
      expiresAt?: string;
      maxClicks?: number | null;
      user: UserRecord | null;
      isLan: boolean;
      clientIp: string;
    }): Promise<LinkRecord> {
      if (!params.user && !params.isLan) {
        throw new AppError(401, "Wymagane logowanie poza siecią lokalną.");
      }

      const targetUrl = validateTargetUrl(params.targetUrl);
      const isAdmin = params.user?.role === "admin";

      let maxClicks: number | null = null;
      if (params.maxClicks !== undefined && params.maxClicks !== null && String(params.maxClicks) !== "") {
        const parsed = Number(params.maxClicks);
        if (!Number.isInteger(parsed) || parsed < 1) {
          throw new AppError(400, "Limit kliknięć musi być liczbą całkowitą >= 1.");
        }
        maxClicks = parsed;
      }

      const expiresAt = parseExpiry(params.expiresPreset, params.expiresAt);
      const createdVia = params.user ? "account" : "lan";
      const ownerId = params.user ? params.user.id : null;
      const createdIp = params.user ? null : params.clientIp;

      let slug: string;
      if (params.customSlug && params.customSlug.trim()) {
        slug = validateCustomSlug(params.customSlug, isAdmin);
        const dup = await db.query(`SELECT id FROM links WHERE LOWER(slug) = LOWER($1)`, [slug]);
        if (dup.rows.length > 0) {
          throw new AppError(409, "Ten alias jest już zajęty.");
        }
      } else {
        slug = generateRandomSlug(6);
        for (let i = 0; i < 6; i++) {
          const dup = await db.query(`SELECT id FROM links WHERE LOWER(slug) = LOWER($1)`, [slug]);
          if (dup.rows.length === 0) break;
          slug = generateRandomSlug(6);
        }
      }

      let inserted;
      try {
        inserted = await db.query(
          `INSERT INTO links (slug, target_url, owner_id, created_ip, created_via, max_clicks, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING *`,
          [slug, targetUrl, ownerId, createdIp, createdVia, maxClicks, expiresAt]
        );
      } catch (err) {
        if ((err as { code?: string }).code === "23505") {
          throw new AppError(409, "Ten alias jest już zajęty.");
        }
        throw err;
      }

      const row = inserted.rows[0];
      return mapLinkRow({
        ...row,
        owner_username: params.user?.username || null,
      });
    },

    async listLinks(params: { user: UserRecord | null; isLan: boolean; clientIp: string; scope?: "own" | "all" }) {
      if (params.user?.role === "admin" && params.scope === "all") {
        const res = await db.query(
          `SELECT l.*, u.username AS owner_username
           FROM links l
           LEFT JOIN users u ON u.id = l.owner_id
           ORDER BY l.created_at DESC`
        );
        return res.rows.map(mapLinkRow);
      }

      if (params.user) {
        const res = await db.query(
          `SELECT l.*, u.username AS owner_username
           FROM links l
           LEFT JOIN users u ON u.id = l.owner_id
           WHERE l.owner_id = $1
           ORDER BY l.created_at DESC`,
          [params.user.id]
        );
        return res.rows.map(mapLinkRow);
      }

      if (params.isLan && params.clientIp) {
        const res = await db.query(
          `SELECT l.*, NULL AS owner_username
           FROM links l
           WHERE l.owner_id IS NULL AND l.created_ip = $1
           ORDER BY l.created_at DESC`,
          [params.clientIp]
        );
        return res.rows.map(mapLinkRow);
      }

      throw new AppError(401, "Wymagane logowanie.");
    },

    async updateLink(params: {
      linkId: string;
      user: UserRecord | null;
      isLan: boolean;
      clientIp: string;
      targetUrl?: string;
      expiresAt?: string | null;
      maxClicks?: number | null;
      isDisabled?: boolean;
      disabledStatus?: 410 | 451;
    }): Promise<LinkRecord> {
      const existing = await assertAccess(params.linkId, params.user, params.isLan, params.clientIp);

      if (existing.isDisabled && existing.disabledStatus === 451 && params.user?.role !== "admin") {
        throw new AppError(403, "Ten link został zablokowany przez administratora.");
      }

      const nextUrl = params.targetUrl !== undefined ? validateTargetUrl(params.targetUrl) : existing.targetUrl;
      const nextExpiresAt =
        params.expiresAt !== undefined
          ? params.expiresAt === null
            ? null
            : parseExpiry(undefined, params.expiresAt)
          : existing.expiresAt;
      const nextMaxClicks =
        params.maxClicks !== undefined
          ? params.maxClicks === null
            ? null
            : Number(params.maxClicks)
          : existing.maxClicks;

      if (nextMaxClicks !== null && (!Number.isInteger(nextMaxClicks) || nextMaxClicks < 1)) {
        throw new AppError(400, "Limit kliknięć musi być liczbą całkowitą >= 1.");
      }

      const nextDisabled = params.isDisabled !== undefined ? params.isDisabled : existing.isDisabled;
      const nextStatus =
        params.user?.role === "admin"
          ? params.disabledStatus !== undefined
            ? params.disabledStatus
            : existing.disabledStatus
          : 410;

      const updated = await db.query(
        `UPDATE links
         SET target_url = $1, expires_at = $2, max_clicks = $3, is_disabled = $4, disabled_status = $5, updated_at = NOW()
         WHERE id = $6
         RETURNING *`,
        [nextUrl, nextExpiresAt, nextMaxClicks, nextDisabled, nextStatus, params.linkId]
      );

      return mapLinkRow({
        ...updated.rows[0],
        owner_username: existing.ownerId ? existing.ownerLabel : null,
      });
    },

    async deleteLink(params: { linkId: string; user: UserRecord | null; isLan: boolean; clientIp: string }) {
      const existing = await assertAccess(params.linkId, params.user, params.isLan, params.clientIp);
      if (existing.isDisabled && existing.disabledStatus === 451 && params.user?.role !== "admin") {
        throw new AppError(403, "Ten link został zablokowany przez administratora.");
      }
      await db.query(`DELETE FROM links WHERE id = $1`, [params.linkId]);
    },

    async getLinkForQr(params: { linkId: string; user: UserRecord | null; isLan: boolean; clientIp: string }) {
      return assertAccess(params.linkId, params.user, params.isLan, params.clientIp);
    },

    async getStats(params: { linkId: string; user: UserRecord | null; isLan: boolean; clientIp: string }) {
      const link = await assertAccess(params.linkId, params.user, params.isLan, params.clientIp);
      const events = await db.query(
        `SELECT clicked_at, referrer, device_type
         FROM click_events
         WHERE link_id = $1
         ORDER BY clicked_at DESC
         LIMIT 50`,
        [params.linkId]
      );
      return {
        link,
        events: events.rows.map((e) => ({
          clickedAt: String(e.clicked_at),
          referrer: e.referrer ? String(e.referrer) : "Bezpośrednie",
          deviceType: e.device_type ? String(e.device_type) : "other",
        })),
      };
    },

    /**
     * Resolves a short slug for redirect, enforcing expiration, click limits, and preview bot exemption.
     */
    async resolveRedirect(params: {
      slug: string;
      userAgent?: string;
      referrer?: string;
    }): Promise<string> {
      const bot = isPreviewBot(params.userAgent);

      return db.transaction(async (tx) => {
        const res = await tx.query(
          `SELECT id, target_url, click_count, max_clicks, expires_at, is_disabled, disabled_status
           FROM links
           WHERE LOWER(slug) = LOWER($1)
           LIMIT 1`,
          [params.slug]
        );
        const row = res.rows[0];
        if (!row) {
          throw new AppError(404, "Ten krótki link nie istnieje.");
        }

        if (row.is_disabled) {
          throw new AppError(Number(row.disabled_status) === 451 ? 451 : 410);
        }

        if (row.expires_at && new Date(String(row.expires_at)).getTime() <= Date.now()) {
          throw new AppError(410, "Ten link przekroczył datę ważności.");
        }

        const maxClicks = row.max_clicks !== null && row.max_clicks !== undefined ? Number(row.max_clicks) : null;
        const currentClicks = Number(row.click_count || 0);
        if (maxClicks !== null && currentClicks >= maxClicks) {
          throw new AppError(410, "Ten link wyczerpał limit kliknięć.");
        }

        if (bot && maxClicks !== null) {
          throw new AppError(403, "Podgląd automatyczny jest wyłączony dla linków z limitem kliknięć.");
        }

        if (!bot) {
          const inc = await tx.query(
            `UPDATE links
             SET click_count = click_count + 1, last_clicked_at = NOW()
             WHERE id = $1 AND (max_clicks IS NULL OR click_count < max_clicks)
             RETURNING id`,
            [String(row.id)]
          );
          if (inc.rows.length === 0) {
            throw new AppError(410, "Ten link wyczerpał limit kliknięć.");
          }

          await tx.query(
            `INSERT INTO click_events (link_id, referrer, device_type) VALUES ($1, $2, $3)`,
            [String(row.id), sanitizeReferrer(params.referrer), detectDeviceType(params.userAgent)]
          );
        }

        return String(row.target_url);
      });
    },
  };
}
