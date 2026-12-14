import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { AppConfig } from "../config.js";
import type { UserRecord } from "../services/auth.service.js";
import { createAuthService } from "../services/auth.service.js";
import { AppError } from "../services/error-page.service.js";
import type { NetworkContext } from "../services/network.service.js";

export const SESSION_COOKIE_NAME = "k3ix_session";
export const HOST_SESSION_COOKIE_NAME = "__Host-k3ix_session";

export function getSessionCookieName(secure: boolean): string {
  return secure ? HOST_SESSION_COOKIE_NAME : SESSION_COOKIE_NAME;
}

const loginSchema = {
  body: {
    type: "object",
    required: ["identifier", "password"],
    additionalProperties: false,
    properties: {
      identifier: { type: "string", minLength: 1, maxLength: 254 },
      password: { type: "string", minLength: 1, maxLength: 128 },
    },
  },
} as const;

const registerSchema = {
  body: {
    type: "object",
    required: ["token", "username", "password", "confirmPassword"],
    additionalProperties: false,
    properties: {
      token: { type: "string", minLength: 1, maxLength: 256 },
      username: { type: "string", minLength: 1, maxLength: 64 },
      password: { type: "string", minLength: 1, maxLength: 128 },
      confirmPassword: { type: "string", minLength: 1, maxLength: 128 },
    },
  },
} as const;

const forgotPasswordSchema = {
  body: {
    type: "object",
    required: ["email"],
    additionalProperties: false,
    properties: {
      email: { type: "string", minLength: 1, maxLength: 254 },
    },
  },
} as const;

const resetPasswordSchema = {
  body: {
    type: "object",
    required: ["token", "password", "confirmPassword"],
    additionalProperties: false,
    properties: {
      token: { type: "string", minLength: 1, maxLength: 256 },
      password: { type: "string", minLength: 1, maxLength: 128 },
      confirmPassword: { type: "string", minLength: 1, maxLength: 128 },
    },
  },
} as const;

declare module "fastify" {
  interface FastifyRequest {
    currentUser: UserRecord | null;
    netContext: NetworkContext;
  }
}

export function setSessionCookie(reply: FastifyReply, token: string, expiresAt: Date, secure: boolean) {
  reply.setCookie(getSessionCookieName(secure), token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    expires: expiresAt,
  });
}

export function clearSessionCookie(reply: FastifyReply, secure: boolean) {
  reply.clearCookie(getSessionCookieName(secure), {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
  });
}

export function registerAuthRoutes(
  app: FastifyInstance,
  authService: ReturnType<typeof createAuthService>,
  config: AppConfig
) {
  app.get("/_api/me", async (request) => {
    return {
      user: request.currentUser,
      isLan: request.netContext.isLan,
      clientIp: request.netContext.isLan ? request.netContext.clientIp : null,
      canCreateAnonymously: request.netContext.isLan,
    };
  });

  app.post(
    "/_api/auth/login",
    {
      schema: loginSchema,
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      const body = request.body as { identifier: string; password: string };
      const previousToken = request.cookies?.[getSessionCookieName(config.cookieSecure)];
      const { user, session } = await authService.login(body.identifier, body.password, previousToken);
      setSessionCookie(reply, session.token, session.expiresAt, config.cookieSecure);
      return { user };
    }
  );

  app.post("/_api/auth/logout", async (request, reply) => {
    const rawToken = request.cookies?.[getSessionCookieName(config.cookieSecure)];
    await authService.logout(rawToken);
    clearSessionCookie(reply, config.cookieSecure);
    return { ok: true };
  });

  app.get(
    "/_api/auth/invite/:token",
    {
      config: {
        rateLimit: {
          max: 20,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request) => {
      const { token } = request.params as { token: string };
      const invite = await authService.validateInviteToken(token);
      return { valid: true, ...invite };
    }
  );

  app.post(
    "/_api/auth/register",
    {
      schema: registerSchema,
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      const body = request.body as {
        token: string;
        username: string;
        password: string;
        confirmPassword: string;
      };
      if (!body.token) {
        throw new AppError(400, "Brak tokenu zaproszenia.");
      }

      const { user, session } = await authService.registerWithInvite({
        token: body.token,
        username: body.username,
        password: body.password,
        confirmPassword: body.confirmPassword,
      });

      setSessionCookie(reply, session.token, session.expiresAt, config.cookieSecure);
      return reply.code(201).send({ user });
    }
  );

  app.post(
    "/_api/auth/forgot-password",
    {
      schema: forgotPasswordSchema,
      config: {
        rateLimit: {
          max: 5,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request) => {
      const body = request.body as { email: string };
      await authService.requestPasswordReset(body.email);
      return {
        ok: true,
        message: "Jeśli konto istnieje, link do zmiany hasła został wysłany na podany e-mail.",
      };
    }
  );

  app.post(
    "/_api/auth/reset-password",
    {
      schema: resetPasswordSchema,
      config: {
        rateLimit: {
          max: 10,
          timeWindow: "15 minutes",
        },
      },
    },
    async (request, reply) => {
      const body = request.body as {
        token: string;
        password: string;
        confirmPassword: string;
      };
      if (!body.token) {
        throw new AppError(400, "Brak tokenu resetu hasła.");
      }

      await authService.resetPassword({
        token: body.token,
        password: body.password,
        confirmPassword: body.confirmPassword,
      });
      clearSessionCookie(reply, config.cookieSecure);
      return { ok: true };
    }
  );
}
