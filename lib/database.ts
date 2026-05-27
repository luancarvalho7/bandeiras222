import { Pool, type PoolClient, type QueryResultRow } from "pg";

import { getRequiredEnv } from "@/lib/server-env";

declare global {
  // eslint-disable-next-line no-var
  var __bandeirasPgPool: Pool | undefined;
}

export function getPool(): Pool {
  if (!global.__bandeirasPgPool) {
    global.__bandeirasPgPool = new Pool({
      host: getRequiredEnv("SUPABASE_DB_HOST"),
      port: Number.parseInt(getRequiredEnv("SUPABASE_DB_PORT"), 10),
      database: getRequiredEnv("SUPABASE_DB_NAME"),
      user: getRequiredEnv("SUPABASE_DB_USER"),
      password: getRequiredEnv("SUPABASE_DB_PASSWORD"),
      ssl: {
        rejectUnauthorized: false,
      },
      max: 5,
    });
  }

  return global.__bandeirasPgPool;
}

export async function withClient<T>(callback: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();

  try {
    return await callback(client);
  } finally {
    client.release();
  }
}

export async function query<T extends QueryResultRow>(sql: string, values?: unknown[]) {
  return getPool().query<T>(sql, values);
}