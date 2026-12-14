import { describe, expect, it } from "vitest";
import { createTestHarness } from "./helpers.js";

describe("LAN vs Public security boundary", () => {
  it("allows anonymous link creation from trusted LAN without Cloudflare headers and tracks createdIp", async () => {
    const { app, db } = await createTestHarness();
    try {
      const res = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { "x-real-ip": "192.168.100.42" },
        payload: { targetUrl: "https://example.com/lan-test", customSlug: "lantest" },
      });

      expect(res.statusCode).toBe(201);
      const body = res.json();
      expect(body.link.shortUrl).toBe("https://go.k3ix.tech/lantest");
      expect(body.link.createdVia).toBe("lan");
      expect(body.link.createdIp).toBe("192.168.100.42");

      // Same LAN IP sees its own links, another LAN IP does not
      const sameIpList = await app.inject({
        method: "GET",
        url: "/_api/links",
        headers: { "x-real-ip": "192.168.100.42" },
      });
      expect(sameIpList.statusCode).toBe(200);
      expect(sameIpList.json().links).toHaveLength(1);

      const otherIpList = await app.inject({
        method: "GET",
        url: "/_api/links",
        headers: { "x-real-ip": "192.168.100.99" },
      });
      expect(otherIpList.statusCode).toBe(200);
      expect(otherIpList.json().links).toHaveLength(0);
    } finally {
      await app.close();
      await db.close();
    }
  });

  it("rejects anonymous creation when CF-Ray or CF-Connecting-IP header is present", async () => {
    const { app, db } = await createTestHarness();
    try {
      const resRay = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: {
          "x-real-ip": "192.168.100.42",
          "cf-ray": "8f1234567890-WAW",
        },
        payload: { targetUrl: "https://example.com/a" },
      });
      expect(resRay.statusCode).toBe(401);

      const resCfIp = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: {
          "x-real-ip": "192.168.100.42",
          "cf-connecting-ip": "89.64.10.20",
        },
        payload: { targetUrl: "https://example.com/b" },
      });
      expect(resCfIp.statusCode).toBe(401);
    } finally {
      await app.close();
      await db.close();
    }
  });

  it("rejects anonymous creation from excluded tunnel IP (192.168.100.201) or external IP", async () => {
    const { app, db } = await createTestHarness();
    try {
      const resTunnel = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { "x-real-ip": "192.168.100.201" },
        payload: { targetUrl: "https://example.com/a" },
      });
      expect(resTunnel.statusCode).toBe(401);

      const resPublic = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { "x-real-ip": "8.8.8.8" },
        payload: { targetUrl: "https://example.com/b" },
      });
      expect(resPublic.statusCode).toBe(401);
    } finally {
      await app.close();
      await db.close();
    }
  });

  it("rate-limits Cloudflare traffic by CF-Connecting-IP rather than shared tunnel X-Real-IP", async () => {
    const { app, db } = await createTestHarness();
    try {
      for (let i = 0; i < 10; i++) {
        const res = await app.inject({
          method: "POST",
          url: "/_api/auth/login",
          headers: {
            "x-real-ip": "192.168.100.201",
            "cf-ray": `ray-a-${i}`,
            "cf-connecting-ip": "198.51.100.10",
          },
          payload: { identifier: "admin", password: "WrongPassword123!" },
        });
        expect(res.statusCode).toBe(401);
      }

      // 11th attempt from same CF-Connecting-IP hits 429
      const blocked = await app.inject({
        method: "POST",
        url: "/_api/auth/login",
        headers: {
          "x-real-ip": "192.168.100.201",
          "cf-ray": "ray-a-11",
          "cf-connecting-ip": "198.51.100.10",
        },
        payload: { identifier: "admin", password: "WrongPassword123!" },
      });
      expect(blocked.statusCode).toBe(429);

      // Different user on another CF-Connecting-IP (same tunnel X-Real-IP) is NOT blocked
      const otherClient = await app.inject({
        method: "POST",
        url: "/_api/auth/login",
        headers: {
          "x-real-ip": "192.168.100.201",
          "cf-ray": "ray-b-1",
          "cf-connecting-ip": "203.0.113.55",
        },
        payload: { identifier: "admin", password: "AdminSuperPassword123!" },
      });
      expect(otherClient.statusCode).toBe(200);
    } finally {
      await app.close();
      await db.close();
    }
  });

  it("blocks cross-subdomain Origin on mutating requests and validates route schemas", async () => {
    const { app, db } = await createTestHarness();
    try {
      const badOrigin = await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: {
          "x-real-ip": "192.168.100.42",
          origin: "https://other.k3ix.tech",
        },
        payload: { targetUrl: "https://example.com" },
      });
      expect(badOrigin.statusCode).toBe(403);

      const badId = await app.inject({
        method: "GET",
        url: "/_api/links/not-a-number/stats",
        headers: { "x-real-ip": "192.168.100.42" },
      });
      expect(badId.statusCode).toBe(400);

      const badBodyType = await app.inject({
        method: "POST",
        url: "/_api/auth/login",
        payload: { identifier: { nested: true }, password: "123" },
      });
      expect(badBodyType.statusCode).toBe(400);
    } finally {
      await app.close();
      await db.close();
    }
  });
});
