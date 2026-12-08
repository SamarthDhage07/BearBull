export interface DbConfig {
  dbEnabled: boolean;
  mysqlHost: string;
  mysqlPort: number;
  mysqlUser: string;
  mysqlPassword: string;
  mysqlDatabase: string;
  databaseUrl: string;
  mysqlSsl: boolean;
  jwtSecret: string;
  jwtExpireMinutes: number;
  signupBonus: number;
}

function parseBool(value: string | undefined, defaultValue: boolean): boolean {
  if (value === undefined || value.trim() === "") return defaultValue;
  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function normalizeMysqlUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  return trimmed.replace(/^mysql\+pymysql:\/\//i, "mysql://");
}

export function getDbConfig(): DbConfig {
  const rawUrl =
    process.env.DATABASE_URL ||
    process.env.MYSQL_URL ||
    process.env.MYSQL_PUBLIC_URL ||
    "";
  const databaseUrl = normalizeMysqlUrl(rawUrl);

  const mysqlHost =
    process.env.MYSQL_HOST || process.env.MYSQLHOST || "127.0.0.1";
  const mysqlPort = Number(
    process.env.MYSQL_PORT || process.env.MYSQLPORT || "3306"
  );
  const mysqlUser =
    process.env.MYSQL_USER || process.env.MYSQLUSER || "root";
  const mysqlPassword =
    process.env.MYSQL_PASSWORD || process.env.MYSQLPASSWORD || "";
  const mysqlDatabase =
    process.env.MYSQL_DATABASE || process.env.MYSQLDATABASE || "bearbull";

  // Enable DB if BEARBULL_DB_ENABLED=true, or if not explicitly disabled and DB credentials exist
  const explicitEnabled = process.env.BEARBULL_DB_ENABLED;
  const dbEnabled =
    explicitEnabled !== undefined && explicitEnabled.trim() !== ""
      ? parseBool(explicitEnabled, true)
      : Boolean(databaseUrl || process.env.MYSQL_HOST || process.env.MYSQLHOST);

  const mysqlSsl = parseBool(process.env.MYSQL_SSL, false);
  const jwtSecret =
    process.env.JWT_SECRET ||
    process.env.AUTH_SECRET ||
    "bearbull-dev-jwt-secret-change-in-prod";
  const jwtExpireMinutes = Math.max(
    5,
    Number(process.env.JWT_EXPIRE_MINUTES || "120")
  );
  const signupBonus = Number(process.env.SIGNUP_BONUS || "100000");

  return {
    dbEnabled,
    mysqlHost,
    mysqlPort,
    mysqlUser,
    mysqlPassword,
    mysqlDatabase,
    databaseUrl,
    mysqlSsl,
    jwtSecret,
    jwtExpireMinutes,
    signupBonus,
  };
}
