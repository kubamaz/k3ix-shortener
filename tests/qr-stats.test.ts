import { describe, expect, it } from "vitest";
import { createTestHarness } from "./helpers.js";

describe("QR codes, click stats, and http.cat error pages", () => {
  it("generates SVG and PNG QR codes and records click stats", async () => {
    const { app, db } = await createTestHarness();
    try {
      const created = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { "x-real-ip": "192.168.100.42" },
        payload: { targetUrl: "https://example.com/qr-target", customSlug: "qrtest" },
      });
      expect(created.statusCode).toBe(201);
      const linkId = created.json().link.id;

      await app.inject({
        method: "GET",
        url: "/qrtest",
        headers: { "user-agent": "Mozilla/5.0 (iPhone)", referer: "https://discord.com/channels/1" },
      });

      const statsRes = await app.inject({
        method: "GET",
        url: `/_api/links/${linkId}/stats`,
        headers: { "x-real-ip": "192.168.100.42" },
      });
      expect(statsRes.statusCode).toBe(200);
      expect(statsRes.json().link.clickCount).toBe(1);
      expect(statsRes.json().events[0].referrer).toBe("discord.com");
      expect(statsRes.json().events[0].deviceType).toBe("mobile");

      const svgRes = await app.inject({
        method: "GET",
        url: `/_api/links/${linkId}/qr?format=svg`,
        headers: { "x-real-ip": "192.168.100.42" },
      });
      expect(svgRes.statusCode).toBe(200);
      expect(svgRes.headers["content-type"]).toContain("image/svg+xml");
      expect(svgRes.body).toContain("<svg");

      const pngRes = await app.inject({
        method: "GET",
        url: `/_api/links/${linkId}/qr?format=png`,
        headers: { "x-real-ip": "192.168.100.42" },
      });
      expect(pngRes.statusCode).toBe(200);
      expect(pngRes.headers["content-type"]).toContain("image/png");
    } finally {
      await app.close();
      await db.close();
    }
  });

  it("renders http.cat HTML for browsers and JSON with catUrl for APIs", async () => {
    const { app, db } = await createTestHarness();
    try {
      const html404 = await app.inject({
        method: "GET",
        url: "/nonexistent-slug",
        headers: { accept: "text/html" },
      });
      expect(html404.statusCode).toBe(404);
      expect(html404.body).toContain("https://http.cat/404.jpg");

      const teapot = await app.inject({
        method: "GET",
        url: "/_coffee",
        headers: { accept: "text/html" },
      });
      expect(teapot.statusCode).toBe(418);
      expect(teapot.body).toContain("https://http.cat/418.jpg");

      const api401 = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { "x-real-ip": "8.8.8.8" },
        payload: { targetUrl: "https://example.com" },
      });
      expect(api401.statusCode).toBe(401);
      expect(api401.json().catUrl).toBe("https://http.cat/401.jpg");
    } finally {
      await app.close();
      await db.close();
    }
  });
});
