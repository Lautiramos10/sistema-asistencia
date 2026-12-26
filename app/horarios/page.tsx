"use client";
import { EmployeeShell } from "@/components/employee-shell";
import { useLoad } from "@/components/use-load";
import { loadShifts, ok, type Property } from "@/lib/db";
import { supabase } from "@/lib/supabase";
import { addDays, fmtDayLong, fmtShift, range, today, weekStart } from "@/lib/time";

export default function Page() { return <EmployeeShell><MySchedule /></EmployeeShell>; }

function MySchedule() {
  const from = today();
  const to = addDays(weekStart(from), 13);
  const { data, error, loading } = useLoad(async () => {
    const db = await supabase();
    const [shifts, properties, allowed] = await Promise.all([
      loadShifts(from, to), ok<Property[]>(db.from("properties").select("id,name,address").order("name")),
      ok<{ property_id: string }[]>(db.from("employee_properties").select("property_id")),
    ]);
    const ids = new Set(allowed.map((a) => a.property_id));
    return { shifts, properties, allowed: properties.filter((p) => ids.has(p.id)) };
  }, from);
  const name = (id: string) => data?.properties.find((p) => p.id === id)?.name;
  return (
    <>
      <h1 className="text-4xl font-extrabold">Mis horarios</h1>
      {loading && <p className="mt-6 text-soft">Cargando…</p>}
      {error && <p role="alert" className="mt-6 text-alert">No se pudieron cargar. Revise internet y vuelva a entrar.</p>}
      {data && (data.shifts.length === 0
        ? <p className="mt-6">No tiene turnos cargados para esta semana ni la próxima. Puede fichar cuando trabaje.</p>
        : <ul className="mt-4">{range(from, to).map((day) => {
            const shifts = data.shifts.filter((s) => s.shift_date === day);
            return (
              <li key={day} className="border-b-2 border-line py-4">
                <h2 className="text-lg text-soft first-letter:uppercase">{day === from ? "Hoy, " : ""}{fmtDayLong(day)}</h2>
                {shifts.length === 0 ? <p>Libre</p> : shifts.map((s) => <p key={s.shift_id} className="mt-1"><b>{name(s.property_id)}</b><br />{fmtShift(s)}</p>)}
              </li>
            );
          })}</ul>)}
      {data && (
        <section className="mt-10">
          <h2 className="text-2xl font-extrabold">Dónde puede fichar</h2>
          {data.allowed.length === 0 ? <p>Todavía no tiene propiedades asignadas.</p>
            : <ul>{data.allowed.map((p) => <li key={p.id} className="border-b-2 border-line py-3"><b>{p.name}</b><br />{p.address}</li>)}</ul>}
        </section>
      )}
    </>
  );
}
