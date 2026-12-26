/**
 * Único código que corre en el servidor. Hace dos cosas:
 *   GET  /api/config   -> le dice al navegador a qué proyecto de Supabase conectarse
 *   POST /api/accounts -> crea el acceso de un empleado o restablece su contraseña
 * La clave secreta vive acá y nunca se envía al navegador.
 */
interface Env {
  ASSETS: { fetch(request: Request): Promise<Response> };
  SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

const fail = (error: string, status: number) => json({ error }, status);

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    const missing = (["SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SECRET_KEY"] as const)
      .filter((name) => !env[name]?.trim());
    if (missing.length) return json({ missing }, 503);

    try {
      if (pathname === "/api/config" && request.method === "GET") {
        return json({ url: base(env), key: env.SUPABASE_PUBLISHABLE_KEY!.trim() });
      }
      if (pathname === "/api/accounts" && request.method === "POST") return await accounts(request, env);
      return fail("No existe esa dirección.", 404);
    } catch (error) {
      console.error(error);
      return fail("El servidor no pudo completar el pedido. Probá de nuevo.", 500);
    }
  },
};

const base = (env: Env) => env.SUPABASE_URL!.trim().replace(/\/+$/, "");

/** Pedido a Supabase en nombre de la persona conectada: se aplican RLS y auditoría. */
function asUser(env: Env, token: string, path: string, method = "GET", body?: unknown) {
  return fetch(base(env) + path, {
    method,
    headers: {
      apikey: env.SUPABASE_PUBLISHABLE_KEY!.trim(),
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      prefer: "return=representation",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Pedido con la clave secreta. Solo para administrar cuentas. */
function asServer(env: Env, path: string, method = "GET", body?: unknown) {
  const key = env.SUPABASE_SECRET_KEY!.trim();
  const headers: Record<string, string> = {
    apikey: key, "content-type": "application/json", "user-agent": "asistencia-worker",
  };
  if (key.startsWith("eyJ")) headers.authorization = `Bearer ${key}`; // clave "service_role" antigua
  return fetch(base(env) + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
}

type AuthUser = { id: string; email?: string };

async function accounts(request: Request, env: Env): Promise<Response> {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return fail("Iniciá sesión de nuevo.", 401);

  // La base decide si es administrador; no se confía en lo que diga el navegador.
  const who = await asUser(env, token, "/rest/v1/rpc/my_context", "POST", {});
  if (who.status === 401) return fail("Tu sesión venció. Iniciá sesión de nuevo.", 401);
  const context = who.ok ? ((await who.json()) as { is_admin?: boolean } | null) : null;
  if (!context?.is_admin) return fail("Solo el administrador puede hacer esto.", 403);

  const input = (await request.json().catch(() => ({}))) as { employee_id?: unknown; password?: unknown };
  const { employee_id: id, password } = input;
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return fail("Falta el empleado.", 400);
  if (typeof password !== "string" || password.length < 6 || password.length > 72) {
    return fail("La contraseña debe tener al menos 6 caracteres.", 400);
  }

  const found = await asUser(env, token, `/rest/v1/employees?id=eq.${id}&select=employee_code,profile_id`);
  const [employee] = (await found.json()) as { employee_code: string; profile_id: string | null }[];
  if (!employee) return fail("No se encontró el empleado.", 404);

  if (employee.profile_id) {
    const reset = await asServer(env, `/auth/v1/admin/users/${employee.profile_id}`, "PUT", { password });
    if (!reset.ok) return authError(reset);
    const flag = await asUser(env, token, "/rest/v1/rpc/require_password_change", "POST", { p_employee_id: id });
    return flag.ok ? json({ ok: true, action: "reset" }) : fail("La contraseña cambió, pero faltó un paso. Repetilo.", 500);
  }

  // Mismo formato que lib/session.tsx. No se envían correos a esta dirección.
  const email = `${employee.employee_code.toLowerCase()}@empleados.invalid`;
  const created = await asServer(env, "/auth/v1/admin/users", "POST", { email, password, email_confirm: true });
  let userId: string;
  if (created.ok) {
    userId = ((await created.json()) as AuthUser).id;
  } else {
    // Quedó una cuenta a medio crear de un intento anterior: se reutiliza.
    const list = await asServer(env, "/auth/v1/admin/users?page=1&per_page=1000");
    const users = list.ok ? ((await list.json()) as { users: AuthUser[] }).users : [];
    const existing = users.find((user) => user.email === email);
    if (!existing) return authError(created);
    const update = await asServer(env, `/auth/v1/admin/users/${existing.id}`, "PUT", { password });
    if (!update.ok) return authError(update);
    userId = existing.id;
  }
  const linked = await asUser(env, token, `/rest/v1/employees?id=eq.${id}`, "PATCH", { profile_id: userId });
  if (!linked.ok || ((await linked.json()) as unknown[]).length === 0) {
    return fail("La cuenta se creó, pero no quedó vinculada. Volvé a tocar «Crear acceso».", 500);
  }
  return json({ ok: true, action: "created" });
}

async function authError(response: Response): Promise<Response> {
  const body = (await response.json().catch(() => ({}))) as { error_code?: string; msg?: string };
  console.error("Supabase Auth", response.status, body.error_code, body.msg);
  if (body.error_code === "weak_password") return fail("Supabase rechazó la contraseña por ser muy simple. Elegí otra.", 400);
  if (response.status === 401 || response.status === 403) {
    return fail("La clave SUPABASE_SECRET_KEY no es válida. Revisala en Cloudflare.", 500);
  }
  return fail(`Supabase no aceptó la cuenta (${body.error_code ?? response.status}).`, 502);
}
