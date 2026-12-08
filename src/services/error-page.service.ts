import type { FastifyReply, FastifyRequest } from "fastify";

export interface HttpErrorMeta {
  code: number;
  title: string;
  defaultMessage: string;
}

export const HTTP_CAT_CATALOG: Record<number, HttpErrorMeta> = {
  400: {
    code: 400,
    title: "Nieprawidłowe żądanie",
    defaultMessage: "Sprawdź poprawność wprowadzonych danych lub formatu aliasu.",
  },
  401: {
    code: 401,
    title: "Wymagane logowanie",
    defaultMessage: "Poza siecią lokalną LAN tworzenie linków wymaga zalogowania na konto.",
  },
  403: {
    code: 403,
    title: "Brak uprawnień",
    defaultMessage: "Nie masz uprawnień do wykonania tej operacji.",
  },
  404: {
    code: 404,
    title: "Nie znaleziono",
    defaultMessage: "Ten krótki link nie istnieje lub adres jest nieprawidłowy.",
  },
  405: {
    code: 405,
    title: "Niedozwolona metoda",
    defaultMessage: "Ta ścieżka nie obsługuje użytej metody HTTP.",
  },
  409: {
    code: 409,
    title: "Konflikt zasobu",
    defaultMessage: "Wybrany alias, username lub adres e-mail jest już zajęty.",
  },
  410: {
    code: 410,
    title: "Link lub zaproszenie wygasło",
    defaultMessage: "Zasób przekroczył datę ważności, limit kliknięć lub został dezaktywowany.",
  },
  413: {
    code: 413,
    title: "Żądanie jest za duże",
    defaultMessage: "Przekroczono dopuszczalny rozmiar przesyłanych danych.",
  },
  418: {
    code: 418,
    title: "Jestem czajniczkiem",
    defaultMessage: "Serwer odmawia zaparzenia kawy w czajniczku.",
  },
  422: {
    code: 422,
    title: "Błąd walidacji",
    defaultMessage: "Przesłane dane nie przeszły weryfikacji poprawności.",
  },
  423: {
    code: 423,
    title: "Konto zablokowane",
    defaultMessage: "To konto zostało zablokowane przez administratora.",
  },
  429: {
    code: 429,
    title: "Za dużo zapytań",
    defaultMessage: "Przekroczono limit prób. Odczekaj chwilę i spróbuj ponownie.",
  },
  451: {
    code: 451,
    title: "Link zablokowany",
    defaultMessage: "Ten link został zablokowany przez administratora.",
  },
  500: {
    code: 500,
    title: "Błąd serwera",
    defaultMessage: "Wystąpił nieoczekiwany błąd po stronie aplikacji.",
  },
  502: {
    code: 502,
    title: "Błąd zewnętrznej usługi",
    defaultMessage: "Błąd komunikacji z zewnętrznym dostawcą poczty (Resend).",
  },
  503: {
    code: 503,
    title: "Usługa niedostępna",
    defaultMessage: "Aplikacja jest chwilowo niedostępna lub trwa konserwacja.",
  },
};

export class AppError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message?: string) {
    const meta = HTTP_CAT_CATALOG[statusCode] || HTTP_CAT_CATALOG[500];
    super(message || meta.defaultMessage);
    this.statusCode = statusCode;
    this.name = "AppError";
  }
}

export function getCatUrl(statusCode: number): string {
  const code = HTTP_CAT_CATALOG[statusCode] ? statusCode : 500;
  return `https://http.cat/${code}.jpg`;
}

function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/**
 * Renders an HTTP error as JSON for API callers or as a themed http.cat HTML page for browsers.
 */
export function renderHttpError(
  request: FastifyRequest,
  reply: FastifyReply,
  statusCode: number,
  customMessage?: string
) {
  const code = HTTP_CAT_CATALOG[statusCode] ? statusCode : 500;
  const meta = HTTP_CAT_CATALOG[code];
  const message = customMessage || meta.defaultMessage;
  const catUrl = getCatUrl(code);

  const accept = (request.headers.accept || "").toLowerCase();
  const wantsJson = request.url.startsWith("/_api/") || (accept.includes("application/json") && !accept.includes("text/html"));

  if (wantsJson) {
    return reply.code(code).send({
      statusCode: code,
      error: meta.title,
      message,
      catUrl,
    });
  }

  const html = `<!DOCTYPE html>
<html lang="pl" data-theme="dark">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${code}: ${escapeHtml(meta.title)} | go.k3ix.tech</title>
  <script>
    (function () {
      var saved = null;
      try { saved = localStorage.getItem('k3ix_theme'); } catch (e) {}
      var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
      document.documentElement.setAttribute('data-theme', saved || (dark ? 'dark' : 'light'));
    })();
  </script>
  <style>
    :root {
      --bg-canvas: #FAF9FC;
      --bg-surface: #FFFFFF;
      --bg-elevated: #F3F1F7;
      --border: #E4E2EB;
      --text-primary: #141218;
      --text-secondary: #595566;
      --accent: #8000FF;
      --accent-hover: #6E00DB;
    }
    html[data-theme="dark"] {
      --bg-canvas: #0F0E13;
      --bg-surface: #17151D;
      --bg-elevated: #201D28;
      --border: #2A2735;
      --text-primary: #F4F3F7;
      --text-secondary: #A19CAE;
      --accent: #8000FF;
      --accent-hover: #9426FF;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 20px;
      background-color: var(--bg-canvas);
      color: var(--text-primary);
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
      line-height: 1.5;
    }
    .card {
      width: 100%;
      max-width: 520px;
      background-color: var(--bg-surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 24px;
      text-align: center;
    }
    .cat-img {
      width: 100%;
      max-width: 440px;
      aspect-ratio: 5 / 4;
      object-fit: cover;
      border-radius: 8px;
      border: 1px solid var(--border);
      background-color: var(--bg-elevated);
      display: block;
      margin: 0 auto 18px;
    }
    .code-fallback {
      display: none;
      margin: 0 auto 18px;
      padding: 40px 20px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background-color: var(--bg-elevated);
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      font-size: 40px;
      font-weight: 700;
    }
    h1 {
      margin: 0 0 8px;
      font-size: 18px;
      font-weight: 600;
    }
    p {
      margin: 0 0 18px;
      font-size: 14px;
      color: var(--text-secondary);
    }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 44px;
      padding: 10px 18px;
      border-radius: 6px;
      background-color: var(--accent);
      color: #FFFFFF;
      text-decoration: none;
      font-weight: 600;
      font-size: 14px;
    }
    .btn:hover { background-color: var(--accent-hover); }
  </style>
</head>
<body>
  <main class="card">
    <img class="cat-img" src="${catUrl}" alt="Kot HTTP ${code}" onerror="this.style.display='none';document.getElementById('cat-fb').style.display='block';" />
    <div id="cat-fb" class="code-fallback">HTTP ${code}</div>
    <h1>${code}: ${escapeHtml(meta.title)}</h1>
    <p>${escapeHtml(message)}</p>
    <a class="btn" href="/">Wróć na go.k3ix.tech</a>
  </main>
</body>
</html>`;

  return reply.code(code).type("text/html; charset=utf-8").send(html);
}
