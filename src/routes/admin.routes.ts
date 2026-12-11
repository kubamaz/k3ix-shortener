import type { FastifyInstance, FastifyRequest } from "fastify";
import type { createAuthService } from "../services/auth.service.js";
import { AppError } from "../services/error-page.service.js";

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

  app.post("/_api/admin/invites", async (request, reply) => {
    const admin = requireAdmin(request);
    const body = (request.body || {}) as { email?: string; note?: string };
    const invite = await authService.createInvite(admin.id, body.email || "", body.note);
    return reply.code(201).send({ invite });
  });

  app.post("/_api/admin/invites/:id/resend", async (request) => {
    const admin = requireAdmin(request);
    const { id } = request.params as { id: string };
    const invite = await authService.resendInvite(id, admin.id);
    return { invite };
  });

  app.delete("/_api/admin/invites/:id", async (request) => {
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

  app.patch("/_api/admin/users/:id/status", async (request) => {
    const admin = requireAdmin(request);
    const { id } = request.params as { id: string };
    const body = (request.body || {}) as {
      isActive?: boolean;
      linkAction?: "keep" | "disable" | "delete";
      reason?: string;
    };

    await authService.setUserStatus({
      targetUserId: id,
      actorUserId: admin.id,
      isActive: Boolean(body.isActive),
      linkAction: body.linkAction,
      reason: typeof body.reason === "string" ? body.reason.slice(0, 500) : undefined,
    });
    return { ok: true };
  });

  app.delete("/_api/admin/users/:id", async (request) => {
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
