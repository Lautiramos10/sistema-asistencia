import { supabase } from "./supabase";

export type Employee = {
  id: string; profile_id: string | null; employee_code: string; first_name: string; last_name: string;
  phone: string | null; job_title: string | null; active: boolean;
};
export type Property = {
  id: string; name: string; address: string; latitude: number; longitude: number;
  radius_m: number; max_accuracy_m: number; active: boolean;
};
export type Session = {
  employee_id: string; property_id: string; entry_event_id: string | null; correction_id: string | null;
  original_in: string | null; original_out: string | null; effective_in: string; effective_out: string | null;
  work_date: string; status: "open" | "complete" | "incomplete"; worked_minutes: number | null;
};
export type Shift = {
  employee_id: string; shift_date: string; source: "weekly" | "exception"; shift_id: string; property_id: string;
  start_time: string | null; end_time: string | null; ends_next_day: boolean;
};
export type ReportRow = {
  employee_id: string; work_date: string; property_id: string; kind: "planned" | "unplanned" | "presence";
  shift_id: string | null; start_at: string | null; end_at: string | null;
  actual_in: string | null; actual_out: string | null; worked_minutes: number | null;
  late_minutes: number | null; early_in_minutes: number | null; early_out_minutes: number | null;
  late_out_minutes: number | null; absent: boolean; incomplete: boolean;
};
export type ShiftInput = {
  weekday?: number; property_id: string; start_time: string | null; end_time: string | null; ends_next_day: boolean;
};

type Result = { data: unknown; error: { message: string; code?: string } | null };

/** Convierte un error técnico en algo que se pueda entender y resolver. */
export function explain(error: unknown): string {
  const { message = "", code } = (error ?? {}) as { message?: string; code?: string };
  if (/fetch|network|load failed/i.test(message)) return "No hay conexión con el servidor. Revisá internet y probá de nuevo.";
  if (code === "23505") {
    if (message.includes("employee_code")) return "Ya existe un empleado con ese legajo.";
    if (message.includes("properties_name")) return "Ya existe una propiedad con ese nombre.";
    return "Ese dato ya existe.";
  }
  if (code === "23514") {
    if (message.includes("attendance_notes_shape")) return "La salida debe ser posterior a la entrada, y la jornada no puede superar 24 horas.";
    if (message.includes("_hours")) return "La salida debe ser posterior a la entrada. Si termina al día siguiente, marcá esa opción.";
    return "Hay un dato fuera de los valores permitidos.";
  }
  if (code === "42501" && !message.startsWith("Solo")) return "No tenés permiso para hacer esto.";
  if (code === "PGRST301" || /jwt/i.test(message)) return "Tu sesión venció. Cerrá sesión y volvé a ingresar.";
  return message || "Algo falló. Probá de nuevo.";
}

export async function ok<T>(query: PromiseLike<Result>): Promise<T> {
  const { data, error } = await query;
  if (error) throw error;
  return data as T;
}

export const rpc = async <T>(name: string, args: object = {}) => ok<T>((await supabase()).rpc(name, args));

/** Supabase entrega como máximo 1000 filas por pedido: esto trae todas, por páginas. */
export async function all<T>(page: (from: number, to: number) => PromiseLike<Result>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const part = await ok<T[]>(page(rows.length, rows.length + 999));
    rows.push(...part);
    if (part.length < 1000) return rows;
  }
}

export async function loadCatalog() {
  const db = await supabase();
  const [employees, properties] = await Promise.all([
    ok<Employee[]>(db.from("employees").select("*").order("last_name").order("first_name")),
    ok<Property[]>(db.from("properties").select("*").order("name")),
  ]);
  return { employees, properties };
}

export async function loadReport(from: string, to: string, employee: string | null = null) {
  const db = await supabase();
  return all<ReportRow>((a, b) => db.rpc("attendance_report", { p_from: from, p_to: to, p_employee_id: employee })
    .order("work_date").order("employee_id").order("shift_id").order("actual_in").range(a, b));
}

export async function loadShifts(from: string, to: string, employee: string | null = null) {
  const db = await supabase();
  return all<Shift>((a, b) => db.rpc("planned_shifts", { p_from: from, p_to: to, p_employee_id: employee })
    .order("shift_date").order("employee_id").order("start_time").order("shift_id").range(a, b));
}

export async function loadSessions(from: string, to: string, filter: { employee?: string; property?: string } = {}) {
  const db = await supabase();
  return all<Session>((a, b) => {
    let q = db.from("work_sessions").select("*").gte("work_date", from).lte("work_date", to);
    if (filter.employee) q = q.eq("employee_id", filter.employee);
    if (filter.property) q = q.eq("property_id", filter.property);
    return q.order("effective_in", { ascending: false }).order("employee_id").range(a, b);
  });
}

/** Pedido al servidor propio (worker/index.ts) para crear accesos o restablecer contraseñas. */
export async function saveAccount(employee_id: string, password: string) {
  const { data } = await (await supabase()).auth.getSession();
  const response = await fetch("/api/accounts", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${data.session?.access_token ?? ""}` },
    body: JSON.stringify({ employee_id, password }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? "El servidor no respondió. Probá de nuevo.");
}
