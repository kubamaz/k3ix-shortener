import type { AppConfig } from "../config.js";
import { AppError } from "./error-page.service.js";

export interface EmailSendResult {
  id: string;
}

export interface EmailService {
  sendInvite(params: { to: string; inviteUrl: string; expiresDays: number }): Promise<EmailSendResult>;
  sendPasswordReset(params: { to: string; resetUrl: string; expiresMinutes: number }): Promise<EmailSendResult>;
}

/**
 * Sends transactional emails via Resend REST API using native fetch.
 */
export function createEmailService(
  config: Pick<AppConfig, "resendApiKey" | "emailFrom">,
  fetchImpl: typeof fetch = fetch
): EmailService {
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
      const subject = "Zaproszenie do go.k3ix.tech";
      const text = [
        "Otrzymałeś zaproszenie do skracacza linków go.k3ix.tech.",
        `Aby utworzyć konto (ważne ${expiresDays} dni), otwórz link:`,
        inviteUrl,
      ].join("\n\n");

      const html = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; color: #141218;">
          <h2 style="margin: 0 0 12px; font-size: 18px;">Zaproszenie do go.k3ix.tech</h2>
          <p style="margin: 0 0 18px; color: #595566; font-size: 14px;">
            Otrzymałeś zaproszenie do utworzenia konta. Link jest jednorazowy i ważny przez ${expiresDays} dni.
          </p>
          <a href="${inviteUrl}" style="display: inline-block; padding: 10px 18px; background-color: #8000FF; color: #FFFFFF; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px;">
            Utwórz konto
          </a>
          <p style="margin: 18px 0 0; font-size: 12px; color: #595566; word-break: break-all;">
            Jeśli przycisk nie działa, skopiuj adres: ${inviteUrl}
          </p>
        </div>
      `;

      return postEmail({ to, subject, html, text });
    },

    sendPasswordReset({ to, resetUrl, expiresMinutes }) {
      const subject = "Reset hasła w go.k3ix.tech";
      const text = [
        "Otrzymaliśmy prośbę o zmianę hasła w go.k3ix.tech.",
        `Link jest ważny przez ${expiresMinutes} minut:`,
        resetUrl,
        "Jeśli to nie Ty, zignoruj tę wiadomość.",
      ].join("\n\n");

      const html = `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; color: #141218;">
          <h2 style="margin: 0 0 12px; font-size: 18px;">Reset hasła w go.k3ix.tech</h2>
          <p style="margin: 0 0 18px; color: #595566; font-size: 14px;">
            Kliknij przycisk poniżej, aby ustawić nowe hasło. Link wygasa za ${expiresMinutes} minut.
          </p>
          <a href="${resetUrl}" style="display: inline-block; padding: 10px 18px; background-color: #8000FF; color: #FFFFFF; text-decoration: none; border-radius: 6px; font-weight: 600; font-size: 14px;">
            Ustaw nowe hasło
          </a>
          <p style="margin: 18px 0 0; font-size: 12px; color: #595566;">
            Jeśli nie prosiłeś o zmianę hasła, zignoruj tę wiadomość.
          </p>
        </div>
      `;

      return postEmail({ to, subject, html, text });
    },
  };
}
