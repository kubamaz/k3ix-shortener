import { describe, expect, it } from "vitest";
import { createTestHarness, extractSessionCookie } from "./helpers.js";

describe("Links, custom slugs, preview bots, TTL, and max_clicks", () => {
  it("enforces 1-2 char slug restriction for non-admins and allows it for admins", async () => {
    const { app, db } = await createTestHarness();
    try {
      const lanShort = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { "x-real-ip": "192.168.100.50" },
        payload: { targetUrl: "https://example.com", customSlug: "ab" },
      });
      expect(lanShort.statusCode).toBe(400);

      const reserved = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { "x-real-ip": "192.168.100.50" },
        payload: { targetUrl: "https://example.com", customSlug: "_admin" },
      });
      expect(reserved.statusCode).toBe(400);

      const reservedWord = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { "x-real-ip": "192.168.100.50" },
        payload: { targetUrl: "https://example.com", customSlug: "admin" },
      });
      expect(reservedWord.statusCode).toBe(400);

      const adminLogin = await app.inject({
        method: "POST",
        url: "/_api/auth/login",
        payload: { identifier: "admin", password: "AdminSuperPassword123!" },
      });
      const adminCookie = extractSessionCookie(adminLogin.headers["set-cookie"]);

      const adminShort = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { cookie: adminCookie },
        payload: { targetUrl: "https://example.com/cv", customSlug: "cv" },
      });
      expect(adminShort.statusCode).toBe(201);
    } finally {
      await app.close();
      await db.close();
    }
  });

  it("blocks preview bots on max_clicks links and exempts them on unlimited links", async () => {
    const { app, db } = await createTestHarness();
    try {
      const limited = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { "x-real-ip": "192.168.100.50" },
        payload: { targetUrl: "https://example.com/secret", customSlug: "once1", maxClicks: 1 },
      });
      expect(limited.statusCode).toBe(201);

      // Preview bot is blocked (403) on click-limited links without leaking target URL
      const botLimited = await app.inject({
        method: "GET",
        url: "/once1",
        headers: { "user-agent": "Discordbot/2.0" },
      });
      expect(botLimited.statusCode).toBe(403);
      expect(botLimited.headers.location).toBeUndefined();

      // First real user click succeeds
      const real1 = await app.inject({
        method: "GET",
        url: "/once1",
        headers: { "user-agent": "Mozilla/5.0 Chrome/120.0" },
      });
      expect(real1.statusCode).toBe(302);

      // Second real user click gets 410 Gone
      const real2 = await app.inject({
        method: "GET",
        url: "/once1",
        headers: { "user-agent": "Mozilla/5.0 Chrome/120.0", accept: "text/html" },
      });
      expect(real2.statusCode).toBe(410);
      expect(real2.body).toContain("https://http.cat/410.jpg");

      // Unlimited link still serves 302 to preview bot without counting clicks
      const unlimited = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { "x-real-ip": "192.168.100.50" },
        payload: { targetUrl: "https://example.com/public", customSlug: "pub1" },
      });
      expect(unlimited.statusCode).toBe(201);

      const botUnlimited = await app.inject({
        method: "GET",
        url: "/pub1",
        headers: { "user-agent": "Discordbot/2.0" },
      });
      expect(botUnlimited.statusCode).toBe(302);
      expect(botUnlimited.headers["cache-control"]).toBe("no-store");

      const stats = await app.inject({
        method: "GET",
        url: `/_api/links/${unlimited.json().link.id}/stats`,
        headers: { "x-real-ip": "192.168.100.50" },
      });
      expect(stats.json().link.clickCount).toBe(0);
    } finally {
      await app.close();
      await db.close();
    }
  });

  it("prevents non-admin owner from lifting 451 admin lock or looping trailing-dot host", async () => {
    const { app, db, sentEmails } = await createTestHarness();
    try {
      const adminLogin = await app.inject({
        method: "POST",
        url: "/_api/auth/login",
        payload: { identifier: "admin", password: "AdminSuperPassword123!" },
      });
      const adminCookie = extractSessionCookie(adminLogin.headers["set-cookie"]);

      await app.inject({
        method: "POST",
        url: "/_api/admin/invites",
        headers: { cookie: adminCookie },
        payload: { email: "owner@example.com" },
      });
      const token = sentEmails[0].url.split("/").pop()!;
      const reg = await app.inject({
        method: "POST",
        url: "/_api/auth/register",
        payload: {
          token,
          username: "linkowner",
          password: "OwnerPassword123!",
          confirmPassword: "OwnerPassword123!",
        },
      });
      const ownerCookie = extractSessionCookie(reg.headers["set-cookie"]);

      const loopRes = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { cookie: ownerCookie },
        payload: { targetUrl: "https://go.k3ix.tech./loop" },
      });
      expect(loopRes.statusCode).toBe(422);

      const created = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { cookie: ownerCookie },
        payload: { targetUrl: "https://example.com/owned", customSlug: "owned1" },
      });
      const linkId = created.json().link.id;

      // Admin applies 451 legal/policy block
      const lockRes = await app.inject({
        method: "PATCH",
        url: `/_api/links/${linkId}`,
        headers: { cookie: adminCookie },
        payload: { isDisabled: true, disabledStatus: 451 },
      });
      expect(lockRes.statusCode).toBe(200);

      // Owner cannot re-enable or delete a 451-locked link
      const unlockAttempt = await app.inject({
        method: "PATCH",
        url: `/_api/links/${linkId}`,
        headers: { cookie: ownerCookie },
        payload: { isDisabled: false },
      });
      expect(unlockAttempt.statusCode).toBe(403);

      const deleteAttempt = await app.inject({
        method: "DELETE",
        url: `/_api/links/${linkId}`,
        headers: { cookie: ownerCookie },
      });
      expect(deleteAttempt.statusCode).toBe(403);
    } finally {
      await app.close();
      await db.close();
    }
  });
});
