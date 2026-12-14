import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import fastifyCookie from "@fastify/cookie";
import fastifyRateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance } from "fastify";
import type { AppConfig } from "./config.js";
import type { DbClient } from "./db/database.js";
import { registerAdminRoutes } from "./routes/admin.routes.js";
import { getSessionCookieName, registerAuthRoutes } from "./routes/auth.routes.js";
import { registerLinkRoutes } from "./routes/link.routes.js";
import { registerPageAndRedirectRoutes } from "./routes/redirect.routes.js";
import { createAuthService } from "./services/auth.service.js";
import { createEmailService, type EmailService } from "./services/email.service.js";
import { AppError, renderHttpError } from "./services/error-page.service.js";
import { createLinkService } from "./services/link.service.js";
import { createNetworkEvaluator, type NetworkContext } from "./services/network.service.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

export interface BuildAppDeps {
  db: DbClient;
  config: AppConfig;
  emailService?: EmailService;
  logger?: boolean;
}

/**
 * Builds and configures the Fastify application instance.
 */
export async function buildApp(deps: BuildAppDeps): Promise<FastifyInstance> {
  const { db, config } = deps;
  const emailService = deps.emailService || createEmailService(config);
  const authService = createAuthService(db, config, emailService);
  const linkService = createLinkService(db, config);
  const evaluateNetwork = createNetworkEvaluator(config);

  const app = Fastify({
    logger: deps.logger
      ? {
          serializers: {
            req(request) {
              return {
                method: request.method,
                url: request.url.replace(
                  /^(\/_invite\/|\/_reset-password\/|\/_api\/auth\/invite\/)[^/?#]+/,
                  "$1[REDACTED]"
                ),
              };
            },
          },
        }
      : false,
    bodyLimit: 64 * 1024,
  });

  await app.register(fastifyCookie);
  await app.register(fastifyRateLimit, {
    global: true,
    max: 180,
    timeWindow: "1 minute",
    keyGenerator: (request) => request.netContext?.clientIp || request.ip,
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      error: "Za dużo zapytań",
      message: `Przekroczono limit zapytań. Spróbuj ponownie za ${Math.ceil(context.ttl / 1000)} s.`,
      catUrl: "https://http.cat/429.jpg",
    }),
  });

  await app.register(fastifyStatic, {
    root: join(__dirname, "public"),
    prefix: "/_assets/",
    decorateReply: false,
    setHeaders(res) {
      res.setHeader("Cache-Control", "no-cache");
    },
  });

  app.decorateRequest("currentUser", null);
  app.decorateRequest("netContext", null as unknown as NetworkContext);

  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://http.cat; connect-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none';"
    );

    if (request.method === "POST" || request.method === "PATCH" || request.method === "DELETE") {
      const rawOrigin = request.headers.origin;
      if (rawOrigin) {
        let originHost = "";
        try {
          originHost = new URL(rawOrigin).host.toLowerCase();
        } catch {
          throw new AppError(403, "Nieprawidłowy nagłówek Origin.");
        }
        const requestHost = (request.headers.host || "").toLowerCase();
        if (originHost !== config.publicHost && (!requestHost || originHost !== requestHost)) {
          throw new AppError(403, "Niedozwolone źródło żądania (Origin).");
        }
      }
    }

    request.netContext = evaluateNetwork(request);
    const sessionToken = request.cookies?.[getSessionCookieName(config.cookieSecure)];
    request.currentUser = await authService.getSessionUser(sessionToken);
  });

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof AppError) {
      return renderHttpError(request, reply, err.statusCode, err.message);
    }
    const fastifyErr = err as { statusCode?: number; code?: string; message?: string };
    if (fastifyErr.code === "FST_ERR_CTP_BODY_TOO_LARGE" || fastifyErr.statusCode === 413) {
      return renderHttpError(request, reply, 413);
    }
    if (fastifyErr.statusCode === 429) {
      return renderHttpError(request, reply, 429, fastifyErr.message);
    }
    if (fastifyErr.statusCode && fastifyErr.statusCode >= 400 && fastifyErr.statusCode < 500) {
      return renderHttpError(request, reply, fastifyErr.statusCode, fastifyErr.message);
    }
    request.log.error(err);
    return renderHttpError(request, reply, 500);
  });

  app.setNotFoundHandler((request, reply) => {
    return renderHttpError(request, reply, 404);
  });

  registerAuthRoutes(app, authService, config);
  registerLinkRoutes(app, linkService);
  registerAdminRoutes(app, authService);
  registerPageAndRedirectRoutes(app, linkService);

  return app;
}
