"use client";
import { EmployeeShell } from "@/components/employee-shell";
import { useLoad } from "@/components/use-load";
import { loadSessions, ok, type Property } from "@/lib/db";
import { supabase } from "@/lib/supabase";
import { addDays, fmtDay, fmtDayLong, fmtMinutes, fmtTime, today, weekStart } from "@/lib/time";

export default function Page() { return <EmployeeShell><MyHistory /></EmployeeShell>; }

function MyHistory() {
  const to = today();
  const from = weekStart(addDays(to, -28));
  const { data, error, loading } = useLoad(async () => {
    const db = await supabase();
    const [sessions, properties] = await Promise.all([loadSessions(from, to), ok<Property[]>(db.from("properties").select("id,name"))]);
    return { sessions, names: new Map(properties.map((p) => [p.id, p.name])) };
  }, to);
  const weeks = new Map<string, NonNullable<typeof data>["sessions"]>();
  for (const s of data?.sessions ?? []) {
    const w = weekStart(s.work_date);
    weeks.set(w, [...(weeks.get(w) ?? []), s]);
  }
  return (
    <>
      <h1 className="text-4xl font-extrabold">Mi historial</h1>
      <p className="mt-1 text-soft">Últimas cinco semanas</p>
      {loading && <p className="mt-6 text-soft">Cargando…</p>}
      {error && <p role="alert" className="mt-6 text-alert">No se pudo cargar. Revise internet y vuelva a entrar.</p>}
      {data && weeks.size === 0 && <p className="mt-6">Todavía no hay fichajes. Aparecerán acá después del primero.</p>}
      {[...weeks].map(([week, sessions]) => (
        <section key={week} className="mt-8">
          <h2 className="border-b-4 border-ink pb-2 text-lg">
            Semana del {fmtDay(week)}<br />
            <span className="text-3xl font-extrabold">{fmtMinutes(sessions.reduce((sum, s) => sum + (s.worked_minutes ?? 0), 0))}</span>
          </h2>
          <ul>{sessions.map((s) => (
            <li key={(s.entry_event_id ?? s.correction_id)!} className="border-b-2 border-line py-4">
              <p className="text-lg text-soft first-letter:uppercase">{fmtDayLong(s.work_date)}</p>
              <p className="font-bold">{data?.names.get(s.property_id)}</p>
              <p>{fmtTime(s.effective_in)} a {s.effective_out ? fmtTime(s.effective_out) : s.status === "open" ? "ahora" : "…"}
                {s.worked_minutes != null && <> ({fmtMinutes(s.worked_minutes)})</>}</p>
              {s.status === "incomplete" && <p className="text-alert">Falta la salida. Avise al administrador a qué hora se fue.</p>}
              {s.correction_id && <p className="text-lg text-soft">Hora corregida por el administrador</p>}
            </li>))}</ul>
        </section>
      ))}
    </>
  );
}
