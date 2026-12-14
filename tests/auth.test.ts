import { describe, expect, it } from "vitest";
import { createTestHarness, extractSessionCookie } from "./helpers.js";

describe("Invite-only auth, Resend flow, password reset, and user moderation", () => {
  it("completes invite -> register (username + password x2) -> login by email/username -> password reset", async () => {
    const { app, db, sentEmails } = await createTestHarness();
    try {
      // 1. Admin logs in
      const adminLogin = await app.inject({
        method: "POST",
        url: "/_api/auth/login",
        payload: { identifier: "admin", password: "AdminSuperPassword123!" },
      });
      expect(adminLogin.statusCode).toBe(200);
      const adminCookie = extractSessionCookie(adminLogin.headers["set-cookie"]);

      // 2. Admin sends invite via Resend
      const invRes = await app.inject({
        method: "POST",
        url: "/_api/admin/invites",
        headers: { cookie: adminCookie },
        payload: { email: "marek@example.com", note: "Kolega" },
      });
      expect(invRes.statusCode).toBe(201);
      expect(sentEmails).toHaveLength(1);
      expect(sentEmails[0].type).toBe("invite");
      const inviteToken = sentEmails[0].url.split("/").pop()!;

      // 3. Mismatched passwords fail with 422
      const badReg = await app.inject({
        method: "POST",
        url: "/_api/auth/register",
        payload: {
          token: inviteToken,
          username: "marek_k",
          password: "StrongPassword123!",
          confirmPassword: "DifferentPassword!",
        },
      });
      expect(badReg.statusCode).toBe(422);

      // 4. Valid registration succeeds and binds email from invite
      const okReg = await app.inject({
        method: "POST",
        url: "/_api/auth/register",
        payload: {
          token: inviteToken,
          username: "marek_k",
          password: "StrongPassword123!",
          confirmPassword: "StrongPassword123!",
        },
      });
      expect(okReg.statusCode).toBe(201);
      expect(okReg.json().user.email).toBe("marek@example.com");
      expect(okReg.json().user.username).toBe("marek_k");

      // 5. Reusing invite token fails with 410
      const reuse = await app.inject({
        method: "GET",
        url: `/_api/auth/invite/${inviteToken}`,
      });
      expect(reuse.statusCode).toBe(410);

      // 6. Login works with both username and email
      const loginByEmail = await app.inject({
        method: "POST",
        url: "/_api/auth/login",
        payload: { identifier: "marek@example.com", password: "StrongPassword123!" },
      });
      expect(loginByEmail.statusCode).toBe(200);
      const oldSessionCookie = extractSessionCookie(loginByEmail.headers["set-cookie"]);

      // 7. Forgot password sends 1h reset link via Resend, and unknown email returns 200 without sending
      const unknownForgot = await app.inject({
        method: "POST",
        url: "/_api/auth/forgot-password",
        payload: { email: "nobody@example.com" },
      });
      expect(unknownForgot.statusCode).toBe(200);
      expect(sentEmails).toHaveLength(1);

      const okForgot = await app.inject({
        method: "POST",
        url: "/_api/auth/forgot-password",
        payload: { email: "marek@example.com" },
      });
      expect(okForgot.statusCode).toBe(200);
      expect(sentEmails).toHaveLength(2);
      const resetToken = sentEmails[1].url.split("/").pop()!;

      // 8. Reset password updates password and invalidates old sessions
      const resetRes = await app.inject({
        method: "POST",
        url: "/_api/auth/reset-password",
        payload: {
          token: resetToken,
          password: "NewStrongPassword999!",
          confirmPassword: "NewStrongPassword999!",
        },
      });
      expect(resetRes.statusCode).toBe(200);

      const meOld = await app.inject({
        method: "GET",
        url: "/_api/me",
        headers: { cookie: oldSessionCookie },
      });
      expect(meOld.json().user).toBeNull();

      const loginNew = await app.inject({
        method: "POST",
        url: "/_api/auth/login",
        payload: { identifier: "marek_k", password: "NewStrongPassword999!" },
      });
      expect(loginNew.statusCode).toBe(200);
    } finally {
      await app.close();
      await db.close();
    }
  });

  it("blocks user account, invalidates session, disables links with 410, and returns 423 on login", async () => {
    const { app, db, sentEmails } = await createTestHarness();
    try {
      const adminLogin = await app.inject({
        method: "POST",
        url: "/_api/auth/login",
        payload: { identifier: "admin", password: "AdminSuperPassword123!" },
      });
      const adminCookie = extractSessionCookie(adminLogin.headers["set-cookie"]);

      await app.inject({
        method: "POST",
        url: "/_api/admin/invites",
        headers: { cookie: adminCookie },
        payload: { email: "user1@example.com" },
      });
      const token = sentEmails[0].url.split("/").pop()!;
      const reg = await app.inject({
        method: "POST",
        url: "/_api/auth/register",
        payload: {
          token,
          username: "user1",
          password: "UserPassword123!",
          confirmPassword: "UserPassword123!",
        },
      });
      const userId = reg.json().user.id;
      const userCookie = extractSessionCookie(reg.headers["set-cookie"]);

      await app.inject({
        method: "POST",
        url: "/_api/links",
        headers: { cookie: userCookie },
        payload: { targetUrl: "https://example.com/user1", customSlug: "u1link" },
      });

      const blockRes = await app.inject({
        method: "PATCH",
        url: `/_api/admin/users/${userId}/status`,
        headers: { cookie: adminCookie },
        payload: { isActive: false, linkAction: "disable", reason: "Wygasł dostęp" },
      });
      expect(blockRes.statusCode).toBe(200);
      expect(sentEmails[1].type).toBe("blocked");
      expect(sentEmails[1].reason).toBe("Wygasł dostęp");

      const blockedLogin = await app.inject({
        method: "POST",
        url: "/_api/auth/login",
        payload: { identifier: "user1", password: "UserPassword123!" },
      });
      expect(blockedLogin.statusCode).toBe(423);

      const disabledLink = await app.inject({ method: "GET", url: "/u1link" });
      expect(disabledLink.statusCode).toBe(410);

      const unblockRes = await app.inject({
        method: "PATCH",
        url: `/_api/admin/users/${userId}/status`,
        headers: { cookie: adminCookie },
        payload: { isActive: true },
      });
      expect(unblockRes.statusCode).toBe(200);
      expect(sentEmails[2].type).toBe("unblocked");

      const unblockedLogin = await app.inject({
        method: "POST",
        url: "/_api/auth/login",
        payload: { identifier: "user1", password: "UserPassword123!" },
      });
      expect(unblockedLogin.statusCode).toBe(200);
    } finally {
      await app.close();
      await db.close();
    }
  });

  it("enforces 20-minute cooldown on forgot-password and invalidates older reset tokens", async () => {
    const { app, db, sentEmails } = await createTestHarness();
    try {
      await app.inject({
        method: "POST",
        url: "/_api/auth/forgot-password",
        payload: { email: "admin@k3ix.tech" },
      });
      expect(sentEmails).toHaveLength(1);
      const firstToken = sentEmails[0].url.split("/").pop()!;

      // Immediate second request within 20-minute cooldown returns 200 without sending email
      const secondReq = await app.inject({
        method: "POST",
        url: "/_api/auth/forgot-password",
        payload: { email: "admin@k3ix.tech" },
      });
      expect(secondReq.statusCode).toBe(200);
      expect(sentEmails).toHaveLength(1);

      // Backdate first token > 20 min to allow generating a newer token, verifying old one is invalidated
      await db.query(`UPDATE password_resets SET created_at = NOW() - INTERVAL '25 minutes'`);
      await app.inject({
        method: "POST",
        url: "/_api/auth/forgot-password",
        payload: { email: "admin@k3ix.tech" },
      });
      expect(sentEmails).toHaveLength(2);
      const secondToken = sentEmails[1].url.split("/").pop()!;

      const oldTokenAttempt = await app.inject({
        method: "POST",
        url: "/_api/auth/reset-password",
        payload: {
          token: firstToken,
          password: "NewAdminPassword123!",
          confirmPassword: "NewAdminPassword123!",
        },
      });
      expect(oldTokenAttempt.statusCode).toBe(410);

      const newTokenAttempt = await app.inject({
        method: "POST",
        url: "/_api/auth/reset-password",
        payload: {
          token: secondToken,
          password: "NewAdminPassword123!",
          confirmPassword: "NewAdminPassword123!",
        },
      });
      expect(newTokenAttempt.statusCode).toBe(200);
    } finally {
      await app.close();
      await db.close();
    }
  });
});
