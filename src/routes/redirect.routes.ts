import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import type { createLinkService } from "../services/link.service.js";
import { AppError, renderHttpError } from "../services/error-page.service.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = join(__dirname, "..", "public");

export function registerPageAndRedirectRoutes(
  app: FastifyInstance,
  linkService: ReturnType<typeof createLinkService>
) {
  const indexHtml = readFileSync(join(PUBLIC_DIR, "index.html"), "utf8");
  const inviteHtml = readFileSync(join(PUBLIC_DIR, "invite.html"), "utf8");
  const resetPasswordHtml = readFileSync(join(PUBLIC_DIR, "reset-password.html"), "utf8");

  app.get("/_api/health", { config: { rateLimit: false } }, async () => {
    return { ok: true };
  });

  app.get("/_coffee", async (request, reply) => {
    return renderHttpError(request, reply, 418);
  });

  app.get("/_teapot", async (request, reply) => {
    return renderHttpError(request, reply, 418);
  });

  app.get("/_error/:code", async (request, reply) => {
    if (request.currentUser?.role !== "admin" && !request.netContext.isLan) {
      return renderHttpError(request, reply, 403);
    }
    const { code } = request.params as { code: string };
    return renderHttpError(request, reply, Number(code) || 404);
  });

  app.get("/", async (_request, reply) => {
    return reply.type("text/html; charset=utf-8").send(indexHtml);
  });

  app.get("/_admin", async (request, reply) => {
    if (!request.currentUser) {
      return renderHttpError(request, reply, 401);
    }
    if (request.currentUser.role !== "admin") {
      return renderHttpError(request, reply, 403);
    }
    return reply.type("text/html; charset=utf-8").send(indexHtml);
  });

  app.get("/_invite/:token", async (_request, reply) => {
    return reply.type("text/html; charset=utf-8").send(inviteHtml);
  });

  app.get("/_reset-password/:token", async (_request, reply) => {
    return reply.type("text/html; charset=utf-8").send(resetPasswordHtml);
  });

  app.get("/:slug", async (request, reply) => {
    const { slug } = request.params as { slug: string };
    if (slug.startsWith("_") || slug === "favicon.ico" || slug === "robots.txt") {
      throw new AppError(404);
    }

    const userAgent = request.headers["user-agent"];
    const referrer = request.headers.referer;
    const targetUrl = await linkService.resolveRedirect({
      slug,
      userAgent: Array.isArray(userAgent) ? userAgent[0] : userAgent,
      referrer: Array.isArray(referrer) ? referrer[0] : referrer,
    });

    reply.header("Cache-Control", "no-store");
    return reply.redirect(targetUrl, 302);
  });
}
