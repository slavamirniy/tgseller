import "dotenv/config";

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) throw new Error(`Missing required env var: ${name}`);
  return val;
}

function optionalEnv(name: string, fallback: string): string {
  return process.env[name] || fallback;
}

export const config = {
  botToken: requireEnv("BOT_TOKEN"),

  meai: {
    baseUrl: optionalEnv("MEAI_BASE_URL", "https://api.meai.cloud"),
    sessionCookie: requireEnv("MEAI_SESSION_COOKIE"),
    userId: Number(requireEnv("MEAI_USER_ID")),
  },

  db: {
    path: optionalEnv("DB_PATH", "./data/shop.db"),
  },

  economics: {
    apiTokensPerDollar: 500_000,
    markupPercent: Number(optionalEnv("MARKUP_PERCENT", "20")),
  },

  sessionMonitorIntervalMs: 60_000,
} as const;
