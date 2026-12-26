"use client";
import { useState, type ReactNode } from "react";
import { useLoad } from "@/components/use-load";
import { Alert, Busy, Button, Dates, Field, Filters, fullName, PageTitle, Table } from "@/components/ui";
import { downloadCsv } from "@/lib/csv";
import { loadCatalog, loadReport, loadSessions } from "@/lib/db";
import { addDays, dayOf, fmtDay, fmtMinutes, monthEnd, monthStart, today, toLocalInput, weekStart } from "@/lib/time";

const GROUPS = { employee: "Por empleado", property: "Por propiedad", day: "Por día", week: "Por semana y empleado", detail: "Detalle de jornadas" } as const;
type Group = keyof typeof GROUPS;
type Totals = { sessions: number; minutes: number; incomplete: number; late: number; absent: number };
const hours = (minutes: number) => Math.round(minutes / 0.6) / 100;

export default function ReportsPage() {
  const [dates, setDates] = useState(() => ({ from: weekStart(today()), to: addDays(weekStart(today()), 6) }));
  const [group, setGroup] = useState<Group>("employee");
  const { data, error, loading } = useLoad(async () => {
    const [catalog, sessions, report] = await Promise.all([loadCatalog(), loadSessions(dates.from, dates.to), loadReport(dates.from, dates.to)]);
    return { ...catalog, sessions, report };
  }, `${dates.from}${dates.to}`);

  const month = monthStart(today()), lastMonth = monthStart(addDays(month, -1));
  const presets: [string, string, string][] = [["Hoy", today(), today()], ["Esta semana", weekStart(today()), addDays(weekStart(today()), 6)],
    ["Semana pasada", addDays(weekStart(today()), -7), addDays(weekStart(today()), -1)], ["Este mes", month, monthEnd(month)], ["Mes pasado", lastMonth, monthEnd(lastMonth)]];
  const who = (id: string) => fullName(data?.employees.find((e) => e.id === id));
  const where = (id: string) => data?.properties.find((p) => p.id === id)?.name ?? "—";

  const totals = new Map<string, Totals>();
  const keyOf = (employee: string, property: string, day: string) =>
    ({ employee, property, day, week: `${weekStart(day)}|${employee}`, detail: "" })[group];
  const at = (key: string) => totals.get(key) ?? totals.set(key, { sessions: 0, minutes: 0, incomplete: 0, late: 0, absent: 0 }).get(key)!;
  for (const s of data?.sessions ?? []) {
    const t = at(keyOf(s.employee_id, s.property_id, s.work_date));
    t.sessions++; t.minutes += s.worked_minutes ?? 0;
    if (s.status === "incomplete") t.incomplete++;
  }
  for (const r of data?.report ?? []) {
    if (!r.late_minutes && !r.absent) continue;
    const t = at(keyOf(r.employee_id, r.property_id, r.work_date));
    if (r.late_minutes) t.late++;
    if (r.absent) t.absent++;
  }
  const label = (key: string) => group === "employee" ? who(key) : group === "property" ? where(key) : group === "day" ? fmtDay(key)
    : `Semana del ${fmtDay(key.split("|")[0])}: ${who(key.split("|")[1])}`;
  const plain = (key: string) => group === "day" ? [key] : group === "week" ? [key.split("|")[0], who(key.split("|")[1])] : [label(key)];
  const rows = [...totals].sort(([a], [b]) => group === "day" ? a.localeCompare(b) : group === "week" ? a.slice(0, 10).localeCompare(b.slice(0, 10)) || label(a).localeCompare(label(b)) : label(a).localeCompare(label(b)));
  const sum = (field: keyof Totals) => rows.reduce((n, [, t]) => n + t[field], 0);
  const detail = [...(data?.sessions ?? [])].reverse();

  function save() {
    const name = `asistencia-${group === "detail" ? "detalle" : GROUPS[group].toLowerCase().replaceAll(" ", "-")}-${dates.from}-a-${dates.to}`;
    if (group === "detail") {
      const code = (id: string) => data?.employees.find((e) => e.id === id)?.employee_code;
      return downloadCsv(name, ["Fecha", "Legajo", "Empleado", "Propiedad", "Entrada", "Salida", "Horas", "Estado", "Corregida", "Entrada fichada", "Salida fichada"],
        detail.map((s) => [s.work_date, code(s.employee_id), who(s.employee_id), where(s.property_id), local(s.effective_in), local(s.effective_out),
          s.worked_minutes == null ? "" : hours(s.worked_minutes), { open: "Trabajando", complete: "Completa", incomplete: "Falta la salida" }[s.status], s.correction_id ? "Sí" : "No", local(s.original_in), local(s.original_out)]));
    }
    const first = { employee: ["Empleado"], property: ["Propiedad"], day: ["Fecha"], week: ["Semana del", "Empleado"] }[group];
    downloadCsv(name, [...first, "Jornadas", "Horas", "Jornadas sin salida", "Tardanzas", "Ausencias"],
      rows.map(([key, t]) => [...plain(key), t.sessions, hours(t.minutes), t.incomplete, t.late, t.absent]));
  }
  let body: ReactNode = null;
  if (data && group === "detail") body = (
    <Table head={["Fecha", "Empleado", "Propiedad", "Entrada", "Salida", "Tiempo"]} empty="No hay jornadas en estas fechas.">
      {detail.map((s) => <tr key={s.entry_event_id ?? s.correction_id}><td className="whitespace-nowrap">{fmtDay(s.work_date)}</td><td>{who(s.employee_id)}</td><td>{where(s.property_id)}</td>
        <td>{local(s.effective_in).slice(11)}</td><td>{s.effective_out ? (dayOf(s.effective_out) === s.work_date ? local(s.effective_out).slice(11) : local(s.effective_out)) : ""}</td><td className="whitespace-nowrap">{fmtMinutes(s.worked_minutes)}</td></tr>)}
    </Table>);
  else if (data) body = (
    <Table head={[GROUPS[group].replace("Por ", "").replace(/^./, (c) => c.toUpperCase()), "Jornadas", "Horas", "Sin salida", "Tardanzas", "Ausencias"]} empty="No hay datos en estas fechas.">
      {rows.length === 0 ? [] : [...rows.map(([key, t]) => <tr key={key}><td>{label(key)}</td><td>{t.sessions}</td><td className="whitespace-nowrap"><b>{fmtMinutes(t.minutes)}</b></td><td className={t.incomplete ? "font-bold text-alert" : ""}>{t.incomplete}</td><td>{t.late}</td><td>{t.absent}</td></tr>),
        <tr key="total" className="font-extrabold"><td>Total</td><td>{sum("sessions")}</td><td className="whitespace-nowrap">{fmtMinutes(sum("minutes"))}</td><td>{sum("incomplete")}</td><td>{sum("late")}</td><td>{sum("absent")}</td></tr>]}
    </Table>);
  return (
    <>
      <PageTitle actions={<Button kind="main" onClick={save} disabled={!data?.sessions.length && !rows.length}>Descargar para Excel (CSV)</Button>}>Reportes</PageTitle>
      <div className="mb-4 flex flex-wrap gap-2">{presets.map(([name, from, to]) => <Button key={name} aria-pressed={dates.from === from && dates.to === to} className={dates.from === from && dates.to === to ? "bg-spruce text-white hover:!bg-spruce" : ""} onClick={() => setDates({ from, to })}>{name}</Button>)}</div>
      <Filters>
        <Dates {...dates} onChange={(from, to) => setDates({ from, to })} />
        <Field label="Agrupar"><select value={group} onChange={(e) => setGroup(e.target.value as Group)}>{Object.entries(GROUPS).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>
      </Filters>
      {error && <Alert>{error}</Alert>}{loading && <Busy />}
      {data && sessionsWithoutExit(data.sessions) > 0 && <p className="mb-5 border-l-8 border-aspen pl-4">Hay jornadas sin salida en estas fechas. No suman horas hasta que las corrijas en Asistencia.</p>}
      {body}
      <p className="mt-6 max-w-prose text-soft">Las semanas van de lunes a domingo. Un turno nocturno cuenta entero en el día en que empieza. Este reporte no calcula horas extras ni pagos.</p>
    </>
  );
}
const local = (iso: string | null) => toLocalInput(iso).replace("T", " ");
const sessionsWithoutExit = (list: { status: string }[]) => list.filter((s) => s.status === "incomplete").length;
