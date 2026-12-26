import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export class ConfigError extends Error {
  constructor(public missing: string[]) { super("Falta configurar el servidor"); }
}

let client: Promise<SupabaseClient> | null = null;

async function connect(): Promise<SupabaseClient> {
  const saved = localStorage.getItem("config");
  let config = saved ? (JSON.parse(saved) as { url: string; key: string }) : null;
  try {
    const response = await fetch("/api/config");
    const body = await response.json();
    if (response.status === 503 && body.missing) throw new ConfigError(body.missing);
    if (response.ok && body.url) {
      config = body;
      localStorage.setItem("config", JSON.stringify(body));
    }
  } catch (error) {
    if (error instanceof ConfigError || !config) throw error;
  }
  if (!config) throw new Error("Sin configuración");
  return createClient(config.url, config.key, { auth: { detectSessionInUrl: false } });
}

/** Una sola conexión para toda la app. Si falla, el próximo intento empieza de cero. */
export function supabase(): Promise<SupabaseClient> {
  client ??= connect().catch((error) => { client = null; throw error; });
  return client;
}
