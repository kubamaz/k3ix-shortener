import type { AppConfig } from "../config.js";
import { AppError } from "./error-page.service.js";

export interface EmailSendResult {
  id: string;
}

export interface EmailService {
  sendInvite(params: { to: string; inviteUrl: string; expiresDays: number }): Promise<EmailSendResult>;
  sendPasswordReset(params: { to: string; resetUrl: string; expiresMinutes: number }): Promise<EmailSendResult>;
  sendAccountBlocked(params: { to: string; username: string; reason?: string }): Promise<EmailSendResult>;
  sendAccountUnblocked(params: { to: string; username: string }): Promise<EmailSendResult>;
}

function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function renderEmailLayout(params: {
  logoUrl: string;
  title: string;
  bodyHtml: string;
  ctaLabel?: string;
  ctaUrl?: string;
  footerText: string;
}): string {
  const ctaBlock =
    params.ctaLabel && params.ctaUrl
      ? `<div style="margin: 22px 0 18px;">
           <a href="${escapeHtml(params.ctaUrl)}" style="display: inline-block; padding: 11px 20px; background-color: #8000FF; color: #FFFFFF; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px;">
             ${escapeHtml(params.ctaLabel)}
           </a>
         </div>
         <p style="margin: 0 0 18px; font-size: 12px; color: #595566; word-break: break-all;">
           Jeśli przycisk nie działa, otwórz ten link w przeglądarce:<br />
           <a href="${escapeHtml(params.ctaUrl)}" style="color: #6E00DB;">${escapeHtml(params.ctaUrl)}</a>
         </p>`
      : "";

  return `<!DOCTYPE html>
<html lang="pl">
<body style="margin: 0; padding: 24px 12px; background-color: #FAF9FC; font-family: -apple-system, BlinkMacSystemFont, 'Inter', 'Segoe UI', Roboto, sans-serif; color: #141218; line-height: 1.55;">
  <div style="max-width: 520px; margin: 0 auto; background-color: #FFFFFF; border: 1px solid #E4E2EB; border-radius: 8px; overflow: hidden;">
    <div style="padding: 16px 24px; background-color: #17151D; border-bottom: 1px solid #2A2735;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0">
        <tr>
          <td style="width: 28px; height: 28px; vertical-align: middle;">
            <img src="${escapeHtml(params.logoUrl)}" width="28" height="28" alt="Go URL Shortener" style="display: block; border-radius: 6px;" />
          </td>
          <td style="padding-left: 10px; color: #F4F3F7; font-weight: 700; font-size: 15px; letter-spacing: -0.01em;">
            Go URL Shortener
          </td>
        </tr>
      </table>
    </div>
    <div style="padding: 24px;">
      <h1 style="margin: 0 0 12px; font-size: 18px; font-weight: 600; color: #141218;">${escapeHtml(params.title)}</h1>
      ${params.bodyHtml}
      ${ctaBlock}
      <hr style="border: none; border-top: 1px solid #E4E2EB; margin: 20px 0 14px;" />
      <p style="margin: 0; font-size: 12px; color: #595566;">${escapeHtml(params.footerText)}</p>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Sends transactional emails via Resend REST API using native fetch.
 */
export function createEmailService(
  config: Pick<AppConfig, "resendApiKey" | "emailFrom" | "publicBaseUrl">,
  fetchImpl: typeof fetch = fetch
): EmailService {
  const logoUrl = `${config.publicBaseUrl}/_assets/logo.png`;
  async function postEmail(payload: {
    to: string;
    subject: string;
    html: string;
    text: string;
  }): Promise<EmailSendResult> {
    if (!config.resendApiKey) {
      throw new AppError(502, "Brak skonfigurowanego klucza RESEND_API_KEY.");
    }

    let response: Response;
    try {
      response = await fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.resendApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: config.emailFrom,
          to: [payload.to],
          subject: payload.subject,
          html: payload.html,
          text: payload.text,
        }),
      });
    } catch {
      throw new AppError(502, "Nie udało się połączyć z API Resend.");
    }

    if (!response.ok) {
      throw new AppError(502, `API Resend zwróciło błąd (${response.status}).`);
    }

    const data = (await response.json()) as { id?: string };
    return { id: data.id || "sent" };
  }

  return {
    sendInvite({ to, inviteUrl, expiresDays }) {
      const subject = "Zaproszenie do Go URL Shortener (go.k3ix.tech)";
      const text = [
        "Otrzymałeś zaproszenie do Go URL Shortener (go.k3ix.tech).",
        `Link rejestracyjny jest jednorazowy i ważny przez ${expiresDays} dni:`,
        inviteUrl,
      ].join("\n\n");

      const html = renderEmailLayout({
        logoUrl,
        title: "Zaproszenie do założenia konta",
        bodyHtml: `<p style="margin: 0; font-size: 14px; color: #595566;">Otrzymałeś zaproszenie do skracacza linków <strong style="color: #141218;">go.k3ix.tech</strong>. Link jest jednorazowy i ważny przez ${expiresDays} dni.</p>`,
        ctaLabel: "Utwórz konto",
        ctaUrl: inviteUrl,
        footerText: "Jeśli nie spodziewałeś się tej wiadomości, zignoruj ją.",
      });

      return postEmail({ to, subject, html, text });
    },

    sendPasswordReset({ to, resetUrl, expiresMinutes }) {
      const subject = "Reset hasła w Go URL Shortener";
      const text = [
        "Otrzymaliśmy prośbę o zmianę hasła do konta w go.k3ix.tech.",
        `Link jest ważny przez ${expiresMinutes} minut:`,
        resetUrl,
        "Jeśli to nie Ty, zignoruj tę wiadomość.",
      ].join("\n\n");

      const html = renderEmailLayout({
        logoUrl,
        title: "Reset hasła",
        bodyHtml: `<p style="margin: 0; font-size: 14px; color: #595566;">Kliknij przycisk poniżej, aby ustawić nowe hasło do swojego konta. Link wygasa za ${expiresMinutes} minut.</p>`,
        ctaLabel: "Ustaw nowe hasło",
        ctaUrl: resetUrl,
        footerText: "Jeśli nie prosiłeś o zmianę hasła, zignoruj tę wiadomość.",
      });

      return postEmail({ to, subject, html, text });
    },

    sendAccountBlocked({ to, username, reason }) {
      const subject = "Informacja o blokadzie konta w Go URL Shortener";
      const cleanReason = reason?.trim();
      const text = [
        `Twoje konto (${username}) w Go URL Shortener (go.k3ix.tech) zostało zablokowane przez administratora.`,
        cleanReason ? `Podany powód: ${cleanReason}` : "Nie podano szczegółowego powodu.",
      ].join("\n\n");

      const reasonBlock = cleanReason
        ? `<div style="margin-top: 14px; padding: 12px 14px; background-color: #F3F1F7; border-left: 3px solid #8000FF; border-radius: 4px; font-size: 13px; color: #141218;">
             <strong>Powód:</strong> ${escapeHtml(cleanReason)}
           </div>`
        : "";

      const html = renderEmailLayout({
        logoUrl,
        title: "Konto zostało zablokowane",
        bodyHtml: `<p style="margin: 0; font-size: 14px; color: #595566;">Twoje konto (<strong style="color: #141218;">${escapeHtml(username)}</strong>) w serwisie go.k3ix.tech zostało zablokowane przez administratora.</p>${reasonBlock}`,
        footerText: "W razie pytań skontaktuj się z administratorem.",
      });

      return postEmail({ to, subject, html, text });
    },

    sendAccountUnblocked({ to, username }) {
      const subject = "Konto zostało odblokowane w Go URL Shortener";
      const text = [
        `Twoje konto (${username}) w Go URL Shortener (go.k3ix.tech) zostało odblokowane przez administratora.`,
        "Możesz się ponownie zalogować w serwisie.",
      ].join("\n\n");

      const html = renderEmailLayout({
        logoUrl,
        title: "Konto zostało odblokowane",
        bodyHtml: `<p style="margin: 0; font-size: 14px; color: #595566;">Twoje konto (<strong style="color: #141218;">${escapeHtml(username)}</strong>) w serwisie go.k3ix.tech zostało odblokowane przez administratora. Możesz już ponownie się zalogować.</p>`,
        footerText: "Jeśli masz pytania, skontaktuj się z administratorem.",
      });

      return postEmail({ to, subject, html, text });
    },
  };
}
