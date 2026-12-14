export interface AppConfig {
  publicBaseUrl: string;
  publicHost: string;
  port: number;
  databaseUrl: string;
  trustedLanCidrs: string[];
  trustedProxyCidrs: string[];
  excludedIps: string[];
  cookieSecure: boolean;
  adminEmail: string;
  adminUsername: string;
  adminPassword: string;
  resendApiKey: string;
  emailFrom: string;
  inviteTtlDays: number;
  passwordResetTtlMinutes: number;
  passwordResetCooldownMinutes: number;
}

function parseCsv(value: string | undefined, fallback: string[]): string[] {
  if (value === undefined) return fallback;
  return value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * Loads and validates runtime configuration from environment variables.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const publicBaseUrl = (env.PUBLIC_BASE_URL || "https://go.k3ix.tech").replace(/\/+$/, "");
  const parsedBase = new URL(publicBaseUrl);

  return {
    publicBaseUrl,
    publicHost: parsedBase.host.toLowerCase(),
    port: Number(env.PORT || 3000),
    databaseUrl: env.DATABASE_URL || "postgresql://shortener_app:shortener@localhost:5432/shortener",
    trustedLanCidrs: parseCsv(env.TRUSTED_LAN_CIDRS, ["192.168.100.0/24"]),
    trustedProxyCidrs: parseCsv(env.TRUSTED_PROXY_CIDRS, ["127.0.0.0/8", "172.16.0.0/12", "::1/128"]),
    excludedIps: parseCsv(env.EXCLUDED_IPS, []),
    cookieSecure: (env.COOKIE_SECURE ?? "true").toLowerCase() === "true",
    adminEmail: env.ADMIN_EMAIL || "admin@k3ix.tech",
    adminUsername: env.ADMIN_USERNAME || "admin",
    adminPassword: env.ADMIN_PASSWORD || "",
    resendApiKey: env.RESEND_API_KEY || "",
    emailFrom: env.EMAIL_FROM || "Go URL Shortener <noreply@k3ix.tech>",
    inviteTtlDays: Number(env.INVITE_TTL_DAYS || 7),
    passwordResetTtlMinutes: Number(env.PASSWORD_RESET_TTL_MINUTES || 60),
    passwordResetCooldownMinutes: Number(env.PASSWORD_RESET_COOLDOWN_MINUTES || 20),
  };
}
