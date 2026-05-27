import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { getRequiredEnv } from "@/lib/server-env";

const SCHEMA_NAME = "bandeiras_conecta";
type SupabaseAdminClient = SupabaseClient<any, any, string, any, any>;

declare global {
  // eslint-disable-next-line no-var
  var __bandeirasSupabaseAdmin: SupabaseAdminClient | undefined;
}

export function getSupabaseAdmin(): SupabaseAdminClient {
  if (!global.__bandeirasSupabaseAdmin) {
    global.__bandeirasSupabaseAdmin = createClient(
      getRequiredEnv("SUPABASE_PROJECT_URL"),
      getRequiredEnv("SUPABASE_SERVICE_ROLE_KEY"),
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
          detectSessionInUrl: false,
        },
        db: {
          schema: SCHEMA_NAME,
        },
      },
    );
  }

  return global.__bandeirasSupabaseAdmin;
}
