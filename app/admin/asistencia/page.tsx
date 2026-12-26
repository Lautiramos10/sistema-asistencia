"use client";
import { useEffect, useState } from "react";
import { useLoad } from "@/components/use-load";
import { ActionButton, Alert, Busy, Button, Dates, Field, Filters, fullName, Modal, PageTitle, PickEmployee, PickProperty, SaveForm, Table } from "@/components/ui";
import { all, loadCatalog, loadSessions, ok, rpc, type Employee, type Property, type Session } from "@/lib/db";
import { param } from "@/lib/query";
import { supabase } from "@/lib/supabase";
import { addDays, dayOf, fmtDay, fmtMinutes, fmtTime, fromLocalInput, today, toLocalInput } from "@/lib/time";

const STATUS = { open: "Trabajando", complete: "Completa", incomplete: "Falta la salida" };
const REASONS: Record<string, string> = {
  TOO_FAR: "Fuera del radio", LOW_ACCURACY: "GPS impreciso", INVALID_LOCATION: "Sin ubicación", QR_INVALID: "Código desconocido",
  QR_REVOKED: "Cartel reemplazado", NOT_AUTHORIZED: "Propiedad no asignada", PROPERTY_INACTIVE: "Propiedad inactiva",
  EMPLOYEE_INACTIVE: "Empleado inactivo", DUPLICATE: "Fichaje repetido", STATE_CHANGED: "Pantalla desactualizada",
  NO_EMPLOYEE: "Cuenta sin empleado", INVALID_REQUEST: "Pedido incompleto",
};

export default function AttendancePage() {
  const [dates, setDates] = useState(() => ({ from: addDays(today(), -6), to: today() }));
  const [employee, setEmployee] = useState("");
  const [property, setProperty] = useState("");
  const [status, setStatus] = useState("");
  const [tab, setTab] = useState<"sessions" | "rejected">("sessions");
  const [editing, setEditing] = useState<Session | "new" | null>(null);
  useEffect(() => { queueMicrotask(() => {
    const e = param("empleado"), s = param("estado");
    if (e) { setEmployee(e); setDates({ from: addDays(today(), -30), to: today() }); }
    if (s) { setStatus(s); setDates({ from: addDays(today(), -14), to: today() }); }
  }); }, []);
  const catalog = useLoad(loadCatalog, "catalog");
  const { data, error, loading, reload } = useLoad(() => loadSessions(dates.from, dates.to, { employee, property }), `${dates.from}${dates.to}${employee}${property}`);
  const employees = catalog.data?.employees ?? [], properties = catalog.data?.properties ?? [];
  const rows = (data ?? []).filter((s) => !status || s.status === status);
  return (
    <>
      <PageTitle actions={<Button onClick={() => setEditing("new")} disabled={!catalog.data}>Agregar jornada no fichada</Button>}>Asistencia</PageTitle>
      <Filters>
        <Dates {...dates} onChange={(from, to) => setDates({ from, to })} />
        <Field label="Empleado"><PickEmployee employees={employees} value={employee} onChange={setEmployee} all="Todos" /></Field>
        <Field label="Propiedad"><PickProperty properties={properties} value={property} onChange={setProperty} all="Todas" /></Field>
      </Filters>
      <div className="mb-4 flex flex-wrap items-center gap-6 border-b border-line">
        {([["sessions", "Entradas y salidas"], ["rejected", "Fichajes rechazados"]] as const).map(([id, label]) => (
          <button key={id} aria-pressed={tab === id} onClick={() => setTab(id)} className={`-mb-px min-h-11 border-b-4 text-lg ${tab === id ? "border-spruce font-extrabold" : "border-transparent"}`}>{label}</button>))}
      </div>
      {catalog.error && <Alert>{catalog.error}</Alert>}
      {tab === "rejected" ? <Rejected {...dates} employee={employee} property={property} employees={employees} properties={properties} /> : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-4">
            <select aria-label="Estado" value={status} onChange={(e) => setStatus(e.target.value)} className="!w-auto"><option value="">Todos los estados</option>{Object.entries(STATUS).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
            {data && <p>{rows.length} {rows.length === 1 ? "jornada" : "jornadas"}, <b>{fmtMinutes(rows.reduce((n, s) => n + (s.worked_minutes ?? 0), 0))}</b> en total</p>}
          </div>
          {error && <Alert>{error}</Alert>}{loading && !data && <Busy />}
          {data && <Table head={["Fecha", "Empleado", "Propiedad", "Entrada", "Salida", "Tiempo", "Estado", ""]} empty="No hay fichajes con estos filtros.">
            {rows.map((s) => (
              <tr key={s.entry_event_id ?? s.correction_id}>
                <td className="whitespace-nowrap">{fmtDay(s.work_date)}</td><td>{fullName(employees.find((e) => e.id === s.employee_id))}</td><td>{properties.find((p) => p.id === s.property_id)?.name}</td>
                <td className="whitespace-nowrap">{fmtTime(s.effective_in)}</td><td className="whitespace-nowrap">{fmtTime(s.effective_out)}{s.effective_out && dayOf(s.effective_out) !== s.work_date && <><br /><span className="text-sm text-soft">del {fmtDay(dayOf(s.effective_out))}</span></>}</td>
                <td className="whitespace-nowrap">{fmtMinutes(s.worked_minutes)}</td>
                <td className={s.status === "incomplete" ? "font-bold text-alert" : s.status === "open" ? "font-bold text-spruce" : ""}>{STATUS[s.status]}{s.correction_id && <><br /><span className="text-sm font-normal text-soft">{s.entry_event_id ? "Corregida" : "Cargada a mano"}</span></>}</td>
                <td><Button kind="link" onClick={() => setEditing(s)}>{s.status === "incomplete" ? "Corregir" : "Detalle"}</Button></td>
              </tr>))}
          </Table>}
        </>)}
      {editing && catalog.data && <SessionForm session={editing === "new" ? null : editing} employees={employees} properties={properties} onClose={() => { setEditing(null); reload(); }} />}
    </>
  );
}

type Note = { id: string; note_type: "comment" | "correction" | "void"; corrected_in: string | null; corrected_out: string | null; supersedes_note_id: string | null; reason: string; created_at: string };
type EventInfo = { id: string; punch: "in" | "out"; occurred_at: string; distance_m: number; accuracy_m: number };

function SessionForm({ session, employees, properties, onClose }: { session: Session | null; employees: Employee[]; properties: Property[]; onClose: () => void }) {
  const [employee, setEmployee] = useState(session?.employee_id ?? "");
  const [property, setProperty] = useState(session?.property_id ?? "");
  const entry = session?.entry_event_id ?? null;
  const { data } = useLoad(async () => {
    if (!session) return { notes: [], events: [] };
    const db = await supabase();
    // Las jornadas cargadas a mano no tienen fichaje: su historial se sigue de nota en nota.
    const notes = entry
      ? await ok<Note[]>(db.from("attendance_notes").select("*").eq("entry_event_id", entry).order("created_at"))
      : await ok<Note[]>(db.from("attendance_notes").select("*").eq("employee_id", session.employee_id).is("entry_event_id", null).order("created_at"));
    const chain: Note[] = [];
    if (!entry) for (let id: string | null = session.correction_id; id; ) { const n = notes.find((x) => x.id === id); if (!n) break; chain.unshift(n); id = n.supersedes_note_id; }
    const events = entry ? await ok<EventInfo[]>(db.from("attendance_events").select("id,punch,occurred_at,distance_m,accuracy_m").or(`id.eq.${entry},entry_event_id.eq.${entry}`).order("occurred_at")) : [];
    return { notes: entry ? notes : chain, events };
  }, session?.entry_event_id ?? session?.correction_id ?? "new");
  const person = employees.find((e) => e.id === session?.employee_id), place = properties.find((p) => p.id === session?.property_id);
  return (
    <Modal wide title={session ? `${person?.first_name} ${person?.last_name}, ${fmtDay(session.work_date)}` : "Agregar jornada no fichada"} onClose={onClose}>
      {session && (
        <div className="mb-6">
          <p className="mb-3 text-lg">{place?.name}</p>
          {data?.events.map((e) => <p key={e.id}><b>{e.punch === "in" ? "Entrada" : "Salida"} fichada:</b> {fmtTime(e.occurred_at)}, a {e.distance_m} m de la propiedad (margen del GPS: {e.accuracy_m} m)</p>)}
          {entry && !session.original_out && <p className="text-alert">No fichó la salida.</p>}
          {!!data?.notes.length && <><h3 className="mt-4 font-extrabold">Notas</h3><ul>{data.notes.map((n) => (
            <li key={n.id} className="border-b border-line py-2">
              <span className="text-soft">{fmtDay(dayOf(n.created_at))}, {fmtTime(n.created_at)}: </span>
              {n.note_type === "correction" ? <b>Corregida a {fmtTime(n.corrected_in)} a {fmtTime(n.corrected_out)}. </b> : n.note_type === "void" ? <b>Corrección anulada. </b> : null}{n.reason}</li>))}</ul></>}
        </div>)}
      <SaveForm label={session ? "Guardar corrección" : "Agregar jornada"} onDone={onClose}
        onSave={(form) => {
          if (!employee || !property) throw new Error("Elegí el empleado y la propiedad.");
          return rpc("add_attendance_correction", {
            p_employee_id: employee, p_property_id: property, p_corrected_in: fromLocalInput(String(form.get("in"))), p_corrected_out: fromLocalInput(String(form.get("out"))),
            p_reason: String(form.get("reason")).trim(), p_entry_event_id: entry, p_replaces_note_id: entry ? null : session?.correction_id ?? null });
        }}
        extra={session?.correction_id && <VoidButton note={session.correction_id} manual={!entry} onClose={onClose} />}>
        <h3 className="text-lg font-extrabold">{session ? "Corregir las horas" : "Horas trabajadas"}</h3>
        <p className="text-soft">{session ? "El fichaje original no se modifica. La corrección queda guardada con tu motivo y es la que cuentan los reportes." : "Usalo cuando alguien trabajó y no pudo fichar. Queda marcada como cargada a mano."}</p>
        {!session && <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Empleado"><PickEmployee employees={employees} value={employee} onChange={setEmployee} /></Field>
          <Field label="Propiedad"><PickProperty properties={properties} value={property} onChange={setProperty} /></Field></div>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Entrada" hint="Hora de Denver"><input type="datetime-local" name="in" required defaultValue={toLocalInput(session?.effective_in ?? null)} /></Field>
          <Field label="Salida" hint="Hora de Denver"><input type="datetime-local" name="out" required defaultValue={toLocalInput(session?.effective_out ?? null)} /></Field></div>
        <Field label="Motivo"><input name="reason" required placeholder="Ejemplo: olvidó fichar la salida, confirmado por teléfono" /></Field>
      </SaveForm>
      {entry && <details className="mt-6 border-t border-line pt-4"><summary className="font-bold">Agregar un comentario sin cambiar las horas</summary><div className="mt-3">
        <SaveForm label="Agregar comentario" onDone={onClose} onSave={(form) => rpc("add_attendance_comment", { p_entry_event_id: entry, p_text: String(form.get("text")).trim() })}>
          <Field label="Comentario"><input name="text" required /></Field></SaveForm></div></details>}
    </Modal>
  );
}

function VoidButton({ note, manual, onClose }: { note: string; manual: boolean; onClose: () => void }) {
  const [asking, setAsking] = useState(false);
  if (!asking) return <Button onClick={() => setAsking(true)}>Anular corrección</Button>;
  return <span className="flex flex-wrap items-center gap-3">{manual ? "La jornada dejará de contar." : "Volverán las horas fichadas."}
    <ActionButton kind="danger" action={() => rpc("void_attendance_correction", { p_note_id: note, p_reason: "Corrección anulada por el administrador" })} onDone={onClose}>Anular</ActionButton></span>;
}

type Attempt = { id: number; created_at: string; employee_id: string | null; property_id: string | null; reason: string; distance_m: number | null; accuracy_m: number | null };

function Rejected({ from, to, employee, property, employees, properties }: { from: string; to: string; employee: string; property: string; employees: Employee[]; properties: Property[] }) {
  const { data, error } = useLoad(async () => {
    const db = await supabase();
    // Se pide un día de margen en UTC y después se filtra por fecha de Denver.
    const rows = await all<Attempt>((a, b) => {
      let q = db.from("security_attempts").select("*").gte("created_at", `${from}T00:00:00Z`).lt("created_at", `${addDays(to, 2)}T00:00:00Z`);
      if (employee) q = q.eq("employee_id", employee);
      if (property) q = q.eq("property_id", property);
      return q.order("id", { ascending: false }).range(a, b);
    });
    return rows.filter((r) => dayOf(r.created_at) >= from && dayOf(r.created_at) <= to);
  }, `${from}${to}${employee}${property}`);
  if (error) return <Alert>{error}</Alert>;
  if (!data) return <Busy />;
  return (
    <Table head={["Fecha", "Empleado", "Propiedad", "Motivo", "Distancia", "Margen del GPS"]} empty="No hubo fichajes rechazados en estas fechas.">
      {data.map((r) => <tr key={r.id}><td className="whitespace-nowrap">{fmtDay(dayOf(r.created_at))}, {fmtTime(r.created_at)}</td><td>{fullName(employees.find((e) => e.id === r.employee_id))}</td>
        <td>{properties.find((p) => p.id === r.property_id)?.name ?? "—"}</td><td>{REASONS[r.reason] ?? r.reason}</td><td>{r.distance_m == null ? "" : `${r.distance_m} m`}</td><td>{r.accuracy_m == null ? "" : `${r.accuracy_m} m`}</td></tr>)}
    </Table>
  );
}
