/**
 * Runtime configuration comes only from the Lambda environment. Nothing here
 * has a default table name, ARN or URL for AWS: a missing value fails fast
 * instead of silently writing somewhere unexpected.
 */
export interface ApiConfig {
  tableName: string;
  /** Optional SNS topic for cold-wave and critical-shelter alerts. */
  alertTopicArn: string | null;
  /** Reuse a stored forecast younger than this instead of calling Open-Meteo again. */
  forecastReuseMinutes: number;
  openMeteoTimeoutMs: number;
}

/** Extra settings for the functions that talk to Cognito (auth service and data API). */
export interface CognitoConfig {
  userPoolId: string;
  clientId: string;
  /** Read from the Lambda environment; never logged, never returned. */
  clientSecret: string;
  /** Exact browser origins allowed to call the auth service, e.g. https://blanket-run.antiroot.tech */
  allowedOrigins: string[];
  sessionDays: number;
}

export class ConfigError extends Error {
  override name = "ConfigError";
}

export function loadConfig(env: Record<string, string | undefined> = process.env): ApiConfig {
  const tableName = env.TABLE_NAME?.trim();
  if (!tableName) throw new ConfigError("TABLE_NAME is not set");
  const reuse = Number(env.FORECAST_REUSE_MINUTES ?? 50);
  const timeout = Number(env.OPEN_METEO_TIMEOUT_MS ?? 8000);
  return {
    tableName,
    alertTopicArn: env.ALERT_TOPIC_ARN?.trim() || null,
    forecastReuseMinutes: Number.isFinite(reuse) && reuse > 0 ? reuse : 50,
    openMeteoTimeoutMs: Number.isFinite(timeout) && timeout > 0 ? timeout : 8000,
  };
}

export function loadCognitoConfig(env: Record<string, string | undefined> = process.env): CognitoConfig {
  const need = (k: string) => {
    const v = env[k]?.trim();
    if (!v) throw new ConfigError(`${k} is not set`);
    return v;
  };
  const days = Number(env.SESSION_DAYS ?? 7);
  return {
    userPoolId: need("COGNITO_USER_POOL_ID"),
    clientId: need("COGNITO_CLIENT_ID"),
    clientSecret: need("COGNITO_CLIENT_SECRET"),
    allowedOrigins: need("ALLOWED_ORIGINS")
      .split(",")
      .map((o) => o.trim())
      .filter((o) => /^https?:\/\/[^/]+$/.test(o)),
    // Matches or undercuts the app client's refresh-token validity (30 days).
    sessionDays: Number.isFinite(days) && days >= 1 && days <= 30 ? days : 7,
  };
}
