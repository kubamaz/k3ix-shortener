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

  it("exempts preview bots from consuming max_clicks and expires after real click", async () => {
    const { app, db } = await createTestHarness();
    try {
      const created = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { "x-real-ip": "192.168.100.50" },
        payload: { targetUrl: "https://example.com/secret", customSlug: "once1", maxClicks: 1 },
      });
      expect(created.statusCode).toBe(201);

      // Preview bot gets 302 without consuming click
      const botRes = await app.inject({
        method: "GET",
        url: "/once1",
        headers: { "user-agent": "Discordbot/2.0" },
      });
      expect(botRes.statusCode).toBe(302);
      expect(botRes.headers["cache-control"]).toBe("no-store");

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
    } finally {
      await app.close();
      await db.close();
    }
  });
});
