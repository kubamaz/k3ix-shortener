import type { FastifyInstance, FastifyRequest } from "fastify";
import type { createAuthService } from "../services/auth.service.js";
import { AppError } from "../services/error-page.service.js";

const idParamSchema = {
  params: {
    type: "object",
    required: ["id"],
    properties: {
      id: { type: "string", pattern: "^[0-9]{1,18}$" },
    },
  },
} as const;

const createInviteSchema = {
  body: {
    type: "object",
    required: ["email"],
    additionalProperties: false,
    properties: {
      email: { type: "string", minLength: 1, maxLength: 254 },
      note: { type: "string", maxLength: 256 },
    },
  },
} as const;

const updateUserStatusSchema = {
  ...idParamSchema,
  body: {
    type: "object",
    required: ["isActive"],
    additionalProperties: false,
    properties: {
      isActive: { type: "boolean" },
      linkAction: { type: "string", enum: ["keep", "disable", "delete"] },
      reason: { type: "string", maxLength: 500 },
    },
  },
} as const;

function requireAdmin(request: FastifyRequest) {
  if (!request.currentUser) {
    throw new AppError(401, "Wymagane logowanie.");
  }
  if (request.currentUser.role !== "admin") {
    throw new AppError(403, "Dostęp wyłącznie dla administratora.");
  }
  return request.currentUser;
}

export function registerAdminRoutes(
  app: FastifyInstance,
  authService: ReturnType<typeof createAuthService>
) {
  app.get("/_api/admin/invites", async (request) => {
    requireAdmin(request);
    const invites = await authService.listInvites();
    return { invites };
  });

  app.post("/_api/admin/invites", { schema: createInviteSchema }, async (request, reply) => {
    const admin = requireAdmin(request);
    const body = request.body as { email: string; note?: string };
    const invite = await authService.createInvite(admin.id, body.email, body.note);
    return reply.code(201).send({ invite });
  });

  app.post("/_api/admin/invites/:id/resend", { schema: idParamSchema }, async (request) => {
    const admin = requireAdmin(request);
    const { id } = request.params as { id: string };
    const invite = await authService.resendInvite(id, admin.id);
    return { invite };
  });

  app.delete("/_api/admin/invites/:id", { schema: idParamSchema }, async (request) => {
    requireAdmin(request);
    const { id } = request.params as { id: string };
    await authService.revokeInvite(id);
    return { ok: true };
  });

  app.get("/_api/admin/users", async (request) => {
    requireAdmin(request);
    const users = await authService.listUsers();
    return { users };
  });

  app.patch("/_api/admin/users/:id/status", { schema: updateUserStatusSchema }, async (request) => {
    const admin = requireAdmin(request);
    const { id } = request.params as { id: string };
    const body = request.body as {
      isActive: boolean;
      linkAction?: "keep" | "disable" | "delete";
      reason?: string;
    };

    await authService.setUserStatus({
      targetUserId: id,
      actorUserId: admin.id,
      isActive: body.isActive,
      linkAction: body.linkAction,
      reason: typeof body.reason === "string" ? body.reason.slice(0, 500) : undefined,
    });
    return { ok: true };
  });

  app.delete("/_api/admin/users/:id", { schema: idParamSchema }, async (request) => {
    const admin = requireAdmin(request);
    const { id } = request.params as { id: string };
    const query = (request.query || {}) as { deleteLinks?: string };
    const deleteLinks = query.deleteLinks !== "false";

    await authService.deleteUser({
      targetUserId: id,
      actorUserId: admin.id,
      deleteLinks,
    });
    return { ok: true };
  });
}
