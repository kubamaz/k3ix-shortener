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
});
