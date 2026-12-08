export interface AppConfig {
  publicBaseUrl: string;
  publicHost: string;
  port: number;
  databaseUrl: string;
  trustedLanCidrs: string[];
  excludedIps: string[];
  cookieSecure: boolean;
  adminEmail: string;
  adminUsername: string;
  adminPassword: string;
  resendApiKey: string;
  emailFrom: string;
  inviteTtlDays: number;
  passwordResetTtlMinutes: number;
}

function parseCsv(value: string | undefined, fallback: string[]): string[] {
  if (!value) return fallback;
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
    excludedIps: parseCsv(env.EXCLUDED_IPS, ["192.168.100.201"]),
    cookieSecure: (env.COOKIE_SECURE ?? "true").toLowerCase() === "true",
    adminEmail: env.ADMIN_EMAIL || "admin@k3ix.tech",
    adminUsername: env.ADMIN_USERNAME || "admin",
    adminPassword: env.ADMIN_PASSWORD || "",
    resendApiKey: env.RESEND_API_KEY || "",
    emailFrom: env.EMAIL_FROM || "go.k3ix.tech <noreply@k3ix.tech>",
    inviteTtlDays: Number(env.INVITE_TTL_DAYS || 7),
    passwordResetTtlMinutes: Number(env.PASSWORD_RESET_TTL_MINUTES || 60),
  };
}
