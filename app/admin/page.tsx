"use client";
import Link from "next/link";
import { useEffect } from "react";
import { useLoad } from "@/components/use-load";
import { Alert, Busy, fullName, PageTitle, Table } from "@/components/ui";
import { loadCatalog, loadReport, loadSessions, ok } from "@/lib/db";
import { issuesOf } from "@/lib/issues";
import { supabase } from "@/lib/supabase";
import { addDays, dayOf, fmtDay, fmtDayLong, fmtMinutes, fmtTime, today } from "@/lib/time";

type Event = { id: string; employee_id: string; property_id: string; punch: "in" | "out"; occurred_at: string };
type Device = { employee_id: string; first_seen_at: string };

export default function Dashboard() {
  const day = today();
  const { data, error, loading, reload } = useLoad(async () => {
    const db = await supabase();
    const last = (punch: string) => ok<Event[]>(db.from("attendance_events").select("id,employee_id,property_id,punch,occurred_at")
      .eq("punch", punch).order("occurred_at", { ascending: false }).limit(6));
    const [catalog, sessions, report, entries, exits, devices] = await Promise.all([
      loadCatalog(), loadSessions(addDays(day, -14), day), loadReport(day, day), last("in"), last("out"),
      ok<Device[]>(db.from("devices").select("employee_id,first_seen_at").order("first_seen_at")),
    ]);
    // Aviso: alguien que ya usaba un celular empezó a usar otro en los últimos 7 días.
    const seen = new Set<string>();
    const newPhones = devices.filter((d) => {
      const again = seen.has(d.employee_id);
      seen.add(d.employee_id);
      return again && dayOf(d.first_seen_at) >= addDays(day, -7);
    });
    return { ...catalog, sessions, report, entries, exits, newPhones };
  }, day);

  // Se actualiza sola cada minuto mientras la pantalla está a la vista.
  useEffect(() => {
    const timer = setInterval(() => { if (!document.hidden) reload(); }, 60_000);
    return () => clearInterval(timer);
  }, [reload]);

  if (loading) return <Busy />;
  if (error || !data) return <Alert>{error}</Alert>;
  const who = (id: string) => fullName(data.employees.find((e) => e.id === id));
  const where = (id: string) => data.properties.find((p) => p.id === id)?.name;
  const working = data.sessions.filter((s) => s.status === "open");
  const pending = data.sessions.filter((s) => s.status === "incomplete");
  const issues = data.report.flatMap((row) => issuesOf(row).map((issue) => ({ row, issue })));
  const todays = data.sessions.filter((s) => s.work_date === day);

  return (
    <>
      <PageTitle><span className="block first-letter:uppercase">{fmtDayLong(day)}</span></PageTitle>
      <p className="mb-8 max-w-prose text-xl leading-relaxed">
        {working.length === 0 ? "Nadie está trabajando ahora." : <><b>{working.length === 1 ? "1 persona está" : `${working.length} personas están`} trabajando</b> ahora.</>}{" "}
        Hoy hubo {todays.length} {todays.length === 1 ? "entrada" : "entradas"} y se completaron {fmtMinutes(todays.reduce((n, s) => n + (s.worked_minutes ?? 0), 0))}.{" "}
        Hay {data.employees.filter((e) => e.active).length} empleados y {data.properties.filter((p) => p.active).length} propiedades activas.
      </p>
      {pending.length > 0 && (
        <p className="mb-8 border-l-8 border-aspen pl-4 text-lg">
          {pending.length === 1 ? "Hay 1 jornada sin salida" : `Hay ${pending.length} jornadas sin salida`} en las últimas dos semanas. <Link className="font-bold underline" href="/admin/asistencia?estado=incomplete">Corregir</Link>
        </p>)}
      {data.newPhones.map((d) => (
        <p key={d.employee_id + d.first_seen_at} className="mb-8 border-l-8 border-line pl-4 text-lg"><b>{who(d.employee_id)}</b> empezó a usar otro celular el {fmtDay(dayOf(d.first_seen_at))}.</p>))}
      <div className="grid gap-x-12 gap-y-10 xl:grid-cols-2">
        <section><h2 className="mb-2 text-xl font-extrabold">Trabajando ahora</h2>
          <Table head={["Empleado", "Propiedad", "Desde"]} empty="Cuando alguien fiche una entrada, aparecerá acá.">
            {working.map((s) => <tr key={s.entry_event_id}><td>{who(s.employee_id)}</td><td>{where(s.property_id)}</td><td className="whitespace-nowrap">{fmtTime(s.effective_in)}</td></tr>)}
          </Table></section>
        <section><h2 className="mb-2 text-xl font-extrabold">Incidencias de hoy</h2>
          <Table head={["Empleado", "Propiedad", "Incidencia"]} empty="Sin incidencias por ahora.">
            {issues.map(({ row, issue }) => <tr key={`${row.shift_id}${row.employee_id}${row.actual_in}${issue.type}`}><td>{who(row.employee_id)}</td><td>{where(row.property_id)}</td><td>{issue.text}</td></tr>)}
          </Table></section>
        {([["Últimos ingresos", data.entries], ["Últimas salidas", data.exits]] as const).map(([title, events]) => (
          <section key={title}><h2 className="mb-2 text-xl font-extrabold">{title}</h2>
            <Table head={["Empleado", "Propiedad", "Hora"]} empty="Todavía no hay fichajes.">
              {events.map((e) => <tr key={e.id}><td>{who(e.employee_id)}</td><td>{where(e.property_id)}</td>
                <td className="whitespace-nowrap">{dayOf(e.occurred_at) === day ? "" : `${fmtDay(dayOf(e.occurred_at))}, `}{fmtTime(e.occurred_at)}</td></tr>)}
            </Table></section>))}
      </div>
    </>
  );
}
