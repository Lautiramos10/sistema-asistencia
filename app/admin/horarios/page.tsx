"use client";
import { useEffect, useState } from "react";
import { useLoad } from "@/components/use-load";
import { draftOf, newDraft, ShiftRow, toInput, type Draft } from "@/components/shift-editor";
import { ActionButton, Alert, Busy, Button, Field, fullName, Modal, PageTitle, PickEmployee, SaveForm } from "@/components/ui";
import { all, loadCatalog, loadShifts, ok, rpc, type Employee, type Property, type Shift } from "@/lib/db";
import { param } from "@/lib/query";
import { supabase } from "@/lib/supabase";
import { addDays, fmtDay, fmtDayLong, fmtMonth, fmtShift, monthEnd, monthStart, range, today, WEEKDAYS, weekStart } from "@/lib/time";

type Exception = { employee_id: string; exception_date: string; reason: string };
type Modality = "fixed" | "rotating" | "presence";
const MODALITIES: [Modality, string][] = [["fixed", "Horario fijo"], ["rotating", "Horario rotativo"], ["presence", "Solo control de presencia"]];

export default function SchedulesPage() {
  const [anchor, setAnchor] = useState(today);
  const [person, setPerson] = useState("");        // vacío = semana de todos; con persona = su mes
  const [cell, setCell] = useState<{ employee: Employee; day: string } | null>(null);
  const [weekly, setWeekly] = useState<Employee | null>(null);
  const [holiday, setHoliday] = useState(false);
  useEffect(() => { queueMicrotask(() => setPerson(param("empleado"))); }, []);

  const from = person ? weekStart(monthStart(anchor)) : weekStart(anchor);
  const to = person ? addDays(weekStart(monthEnd(anchor)), 6) : addDays(from, 6);
  const { data, error, loading, reload } = useLoad(async () => {
    const db = await supabase();
    const [catalog, shifts, exceptions] = await Promise.all([loadCatalog(), loadShifts(from, to, person || null),
      all<Exception>((a, b) => db.from("schedule_exceptions").select("employee_id,exception_date,reason").gte("exception_date", from).lte("exception_date", to).order("exception_date").order("employee_id").range(a, b))]);
    return { ...catalog, shifts, exceptions };
  }, `${from}${to}${person}`);

  const move = (n: number) => setAnchor(person ? addDays(n > 0 ? monthEnd(anchor) : monthStart(anchor), n) : addDays(anchor, 7 * n));
  const days = range(from, to);
  const content = (employee: Employee, day: string) => {
    const shifts = data!.shifts.filter((s) => s.employee_id === employee.id && s.shift_date === day);
    const exception = data!.exceptions.find((x) => x.employee_id === employee.id && x.exception_date === day);
    return (
      <button type="button" onClick={() => setCell({ employee, day })} aria-label={`${fullName(employee)}, ${fmtDayLong(day)}`}
        className={`h-full min-h-16 w-full rounded-sm p-1.5 text-left align-top text-sm leading-snug hover:bg-mist ${exception ? "border-l-4 border-aspen" : ""}`}>
        {shifts.map((s) => <span key={s.shift_id} className="mb-1 block"><b>{data!.properties.find((p) => p.id === s.property_id)?.name}</b><br />{fmtShift(s)}</span>)}
        {exception && <span className="block text-soft">{shifts.length ? "" : "Libre: "}{exception.reason}</span>}
      </button>);
  };
  const employee = data?.employees.find((e) => e.id === person);
  const active = data?.employees.filter((e) => e.active) ?? [];
  return (
    <>
      <PageTitle actions={<>
        {employee?.active && <Button kind="main" onClick={() => setWeekly(employee)}>Editar horario habitual</Button>}
        <Button onClick={() => setHoliday(true)} disabled={!data}>Cargar feriado</Button></>}>Horarios</PageTitle>
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <div className="w-full sm:w-72"><PickEmployee employees={data?.employees ?? []} value={person} onChange={setPerson} all="Todos, por semana" /></div>
        <Button onClick={() => move(-1)} aria-label="Anterior">‹</Button>
        <Button onClick={() => setAnchor(today())}>Hoy</Button>
        <Button onClick={() => move(1)} aria-label="Siguiente">›</Button>
        <strong className="text-lg first-letter:uppercase">{person ? fmtMonth(anchor) : `${fmtDay(from)} al ${fmtDay(to)}`}</strong>
      </div>
      <p className="mb-4 text-soft">Tocá un día para cambiar solo esa fecha. {person ? "" : "Tocá un nombre para cambiar su horario habitual. "}Las fechas con marca dorada tienen un cambio puntual.</p>
      {loading && <Busy />}{error && <Alert>{error}</Alert>}
      {data && !person && (active.length === 0 ? <p>Primero agregá empleados.</p> : (
        <div className="overflow-x-auto"><table className="w-full min-w-[58rem] table-fixed border-t-2 border-ink">
          <thead><tr><th className="w-40 text-left font-normal text-soft">Empleado</th>{days.map((d) => <th key={d} scope="col" className={`px-1.5 py-2 text-left ${d === today() ? "font-extrabold text-spruce" : "font-normal text-soft"}`}>{fmtDay(d)}</th>)}</tr></thead>
          <tbody>{active.map((e) => (
            <tr key={e.id} className="h-px border-t border-line"><th scope="row" className="py-2 pr-2 text-left align-top"><Button kind="link" className="text-left" onClick={() => setWeekly(e)}>{fullName(e)}</Button></th>
              {days.map((d) => <td key={d} className="h-full align-top">{content(e, d)}</td>)}</tr>))}</tbody></table></div>))}
      {data && employee && (
        <div className="overflow-x-auto"><table className="w-full min-w-[50rem] table-fixed border-t-2 border-ink">
          <thead><tr>{WEEKDAYS.slice(1).map((w) => <th key={w} scope="col" className="px-1.5 py-2 text-left font-normal text-soft">{w}</th>)}</tr></thead>
          <tbody>{range(from, to).filter((_, i) => i % 7 === 0).map((start) => (
            <tr key={start} className="h-px border-t border-line">{range(start, addDays(start, 6)).map((d) => (
              <td key={d} className={`h-full align-top ${d.slice(0, 7) === anchor.slice(0, 7) ? "" : "opacity-45"}`}>
                <span className={`px-1.5 ${d === today() ? "font-extrabold text-spruce" : "text-soft"}`}>{Number(d.slice(8))}</span>{content(employee, d)}</td>))}</tr>))}</tbody></table></div>)}
      {cell && data && <DayForm {...cell} properties={data.properties} shifts={data.shifts.filter((s) => s.employee_id === cell.employee.id && s.shift_date === cell.day)}
        exception={data.exceptions.find((x) => x.employee_id === cell.employee.id && x.exception_date === cell.day)} onClose={() => { setCell(null); reload(); }} />}
      {weekly && data && <WeeklyForm employee={weekly} properties={data.properties} onClose={() => { setWeekly(null); reload(); }} />}
      {holiday && data && <HolidayForm employees={active} onClose={() => { setHoliday(false); reload(); }} />}
    </>
  );
}

function DayForm({ employee, day, properties, shifts, exception, onClose }: {
  employee: Employee; day: string; properties: Property[]; shifts: Shift[]; exception?: Exception; onClose: () => void;
}) {
  const [rows, setRows] = useState<Draft[]>(() => shifts.map((s) => draftOf(s)));
  return (
    <Modal wide title={`${employee.first_name} ${employee.last_name}, ${fmtDayLong(day)}`} onClose={onClose}>
      <SaveForm label="Guardar para esta fecha" onDone={onClose}
        onSave={(form) => rpc("save_schedule_exception", { p_employee_ids: [employee.id], p_date: day, p_reason: String(form.get("reason")).trim(), p_shifts: rows.map((r) => toInput(r, false)) })}
        extra={exception && <ActionButton action={() => rpc("delete_schedule_exception", { p_employee_id: employee.id, p_date: day })} onDone={onClose}>Volver al horario habitual</ActionButton>}>
        <p className="text-soft">El cambio vale solo para esta fecha. Las horas son opcionales: dejalas vacías si no hay una hora obligatoria.</p>
        <div>{rows.length === 0 && <p className="font-bold">Día libre</p>}
          {rows.map((r) => <ShiftRow key={r.key} draft={r} properties={properties} onChange={(d) => setRows(rows.map((x) => (x.key === d.key ? d : x)))} onRemove={() => setRows(rows.filter((x) => x.key !== r.key))} />)}
          <Button className="mt-2" onClick={() => setRows([...rows, newDraft()])}>Agregar turno</Button></div>
        <Field label="Motivo"><input name="reason" required defaultValue={exception?.reason} placeholder="Ejemplo: reemplaza a Rosa" /></Field>
      </SaveForm>
    </Modal>
  );
}

type Version = { id: string; valid_from: string; modality: Modality; tolerance_minutes: number };
type WeeklyRow = { weekday: number; property_id: string; start_time: string | null; end_time: string | null };

function WeeklyForm({ employee, properties, onClose }: { employee: Employee; properties: Property[]; onClose: () => void }) {
  const { data, error } = useLoad(async () => {
    const db = await supabase();
    const versions = await ok<Version[]>(db.from("schedule_versions").select("*").eq("employee_id", employee.id).order("valid_from", { ascending: false }));
    const current = versions.find((v) => v.valid_from <= today());
    const base = current ?? versions.at(-1);
    const shifts = base ? await ok<WeeklyRow[]>(db.from("weekly_shifts").select("*").eq("version_id", base.id).order("start_time")) : [];
    return { base, shifts, future: versions.filter((v) => v.valid_from > today()) };
  }, employee.id);
  return (
    <Modal wide title={`Horario habitual de ${employee.first_name} ${employee.last_name}`} onClose={onClose}>
      {error ? <Alert>{error}</Alert> : !data ? <Busy /> : <WeeklyEditor employee={employee} properties={properties} {...data} onClose={onClose} />}
    </Modal>
  );
}

function WeeklyEditor({ employee, properties, base, shifts, future, onClose }: {
  employee: Employee; properties: Property[]; base?: Version; shifts: WeeklyRow[]; future: Version[]; onClose: () => void;
}) {
  const [rows, setRows] = useState<Draft[]>(() => shifts.map(draftOf));
  const [modality, setModality] = useState<Modality>(base?.modality ?? "fixed");
  const update = (d: Draft) => setRows(rows.map((x) => (x.key === d.key ? d : x)));
  return (
    <SaveForm label="Guardar horario habitual" onDone={onClose} onSave={(form) => rpc("save_weekly_schedule", {
      p_employee_id: employee.id, p_valid_from: String(form.get("valid_from")), p_modality: modality,
      p_tolerance_minutes: Number(form.get("tolerance")), p_shifts: rows.map((r) => toInput(r, true)) })}>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Modalidad"><select value={modality} onChange={(e) => setModality(e.target.value as Modality)}>{MODALITIES.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></Field>
        <Field label="Rige desde" hint="Los días anteriores no cambian."><input name="valid_from" type="date" required min={today()} defaultValue={today()} /></Field>
        <Field label="Tolerancia, en minutos"><input name="tolerance" type="number" min={0} max={120} required defaultValue={base?.tolerance_minutes ?? 10} /></Field>
      </div>
      {modality === "presence" && <p className="border-l-8 border-aspen pl-3">No necesita turnos. Se registran sus entradas, salidas y horas, sin tardanzas ni ausencias.</p>}
      {future.length > 0 && <p className="border-l-8 border-aspen pl-3">Ya hay otro horario cargado que empieza el {future.map((v) => fmtDay(v.valid_from)).join(" y el ")}. Desde esa fecha seguirá rigiendo ese.</p>}
      <div>{WEEKDAYS.slice(1).map((name, i) => {
        const weekday = i + 1;
        const list = rows.filter((r) => r.weekday === weekday);
        const previous = rows.filter((r) => r.weekday === weekday - 1);
        return (
          <section key={name} className="border-t border-line py-3">
            <div className="flex flex-wrap items-baseline gap-x-4"><h3 className="w-24 font-extrabold">{name}</h3>
              {list.length === 0 && <span className="text-soft">Libre</span>}
              <Button kind="link" onClick={() => setRows([...rows, newDraft(weekday)])}>Agregar turno</Button>
              {list.length === 0 && previous.length > 0 && <Button kind="link" onClick={() => setRows([...rows, ...previous.map((p) => newDraft(weekday, p))])}>Copiar el {WEEKDAYS[weekday - 1].toLowerCase()}</Button>}</div>
            {list.map((r) => <ShiftRow key={r.key} draft={r} properties={properties} onChange={update} onRemove={() => setRows(rows.filter((x) => x.key !== r.key))} />)}
          </section>);
      })}</div>
    </SaveForm>
  );
}

function HolidayForm({ employees, onClose }: { employees: Employee[]; onClose: () => void }) {
  return (
    <Modal title="Cargar feriado" onClose={onClose}>
      <SaveForm label="Guardar feriado" onDone={onClose} onSave={async (form) => {
        const ids = form.getAll("employee").map(String);
        if (!ids.length) throw new Error("Elegí al menos un empleado.");
        await rpc("save_schedule_exception", { p_employee_ids: ids, p_date: String(form.get("date")), p_reason: String(form.get("reason")).trim(), p_shifts: [] });
      }}>
        <p className="text-soft">Estas personas quedarán libres ese día y no tendrán ausencia. Si trabajan, pueden fichar igual.</p>
        <Field label="Fecha"><input type="date" name="date" required /></Field>
        <Field label="Motivo"><input name="reason" required placeholder="Ejemplo: Thanksgiving" /></Field>
        <fieldset><legend className="mb-1 font-bold">Quiénes quedan libres</legend><div className="grid gap-x-4 sm:grid-cols-2">{employees.map((e) => (
          <label key={e.id} className="flex items-center gap-2 py-1.5"><input type="checkbox" name="employee" value={e.id} defaultChecked />{fullName(e)}</label>))}</div></fieldset>
      </SaveForm>
    </Modal>
  );
}
