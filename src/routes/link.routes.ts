import type { FastifyInstance } from "fastify";
import { createLinkService } from "../services/link.service.js";
import { generateQrPng, generateQrSvg } from "../services/qr.service.js";

export function registerLinkRoutes(
  app: FastifyInstance,
  linkService: ReturnType<typeof createLinkService>
) {
  app.get("/_api/links", async (request) => {
    const query = (request.query || {}) as { scope?: string };
    const scope = query.scope === "all" ? "all" : "own";
    const links = await linkService.listLinks({
      user: request.currentUser,
      isLan: request.netContext.isLan,
      clientIp: request.netContext.clientIp,
      scope,
    });
    return { links };
  });

  app.post(
    "/_api/links",
    {
      config: {
        rateLimit: {
          max: 60,
          timeWindow: "1 minute",
        },
      },
    },
    async (request, reply) => {
      const body = (request.body || {}) as {
        targetUrl?: string;
        customSlug?: string;
        expiresPreset?: string;
        expiresAt?: string;
        maxClicks?: number | null;
      };

      const link = await linkService.createLink({
        targetUrl: body.targetUrl || "",
        customSlug: body.customSlug,
        expiresPreset: body.expiresPreset,
        expiresAt: body.expiresAt,
        maxClicks: body.maxClicks,
        user: request.currentUser,
        isLan: request.netContext.isLan,
        clientIp: request.netContext.clientIp,
      });

      return reply.code(201).send({ link });
    }
  );

  app.patch("/_api/links/:id", async (request) => {
    const { id } = request.params as { id: string };
    const body = (request.body || {}) as {
      targetUrl?: string;
      expiresAt?: string | null;
      maxClicks?: number | null;
      isDisabled?: boolean;
      disabledStatus?: 410 | 451;
    };

    const link = await linkService.updateLink({
      linkId: id,
      user: request.currentUser,
      isLan: request.netContext.isLan,
      clientIp: request.netContext.clientIp,
      targetUrl: body.targetUrl,
      expiresAt: body.expiresAt,
      maxClicks: body.maxClicks,
      isDisabled: body.isDisabled,
      disabledStatus: body.disabledStatus,
    });

    return { link };
  });

  app.delete("/_api/links/:id", async (request) => {
    const { id } = request.params as { id: string };
    await linkService.deleteLink({
      linkId: id,
      user: request.currentUser,
      isLan: request.netContext.isLan,
      clientIp: request.netContext.clientIp,
    });
    return { ok: true };
  });

  app.get("/_api/links/:id/stats", async (request) => {
    const { id } = request.params as { id: string };
    return linkService.getStats({
      linkId: id,
      user: request.currentUser,
      isLan: request.netContext.isLan,
      clientIp: request.netContext.clientIp,
    });
  });

  app.get("/_api/links/:id/qr", async (request, reply) => {
    const { id } = request.params as { id: string };
    const query = (request.query || {}) as { format?: string; download?: string };
    const link = await linkService.getLinkForQr({
      linkId: id,
      user: request.currentUser,
      isLan: request.netContext.isLan,
      clientIp: request.netContext.clientIp,
    });

    const isDownload = query.download === "1" || query.download === "true";
    if (query.format === "png") {
      const png = await generateQrPng(link.shortUrl);
      if (isDownload) {
        reply.header("Content-Disposition", `attachment; filename="qr-${link.slug}.png"`);
      }
      return reply.type("image/png").send(png);
    }

    const svg = await generateQrSvg(link.shortUrl);
    if (isDownload) {
      reply.header("Content-Disposition", `attachment; filename="qr-${link.slug}.svg"`);
    }
    return reply.type("image/svg+xml; charset=utf-8").send(svg);
  });
}
