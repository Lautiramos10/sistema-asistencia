"use client";
import Link from "next/link";
import { useState } from "react";
import { useLoad } from "@/components/use-load";
import { Alert, Busy, Button, Field, fullName, Modal, PageTitle, SaveForm, Table } from "@/components/ui";
import { all, loadCatalog, ok, saveAccount, type Employee, type Property } from "@/lib/db";
import { supabase } from "@/lib/supabase";

type Assignment = { employee_id: string; property_id: string };

export default function EmployeesPage() {
  const { data, error, loading, reload } = useLoad(async () => {
    const db = await supabase();
    const [catalog, assignments] = await Promise.all([loadCatalog(),
      all<Assignment>((a, b) => db.from("employee_properties").select("employee_id,property_id").order("employee_id").order("property_id").range(a, b))]);
    return { ...catalog, assignments };
  }, "employees");
  const [editing, setEditing] = useState<Employee | "new" | null>(null);
  const [access, setAccess] = useState<Employee | null>(null);
  if (loading && !data) return <Busy />;
  if (error || !data) return <Alert>{error}</Alert>;
  const places = (id: string) => data.assignments.filter((a) => a.employee_id === id).map((a) => data.properties.find((p) => p.id === a.property_id)?.name).filter(Boolean).sort();
  return (
    <>
      <PageTitle actions={<Button kind="main" onClick={() => setEditing("new")}>Agregar empleado</Button>}>Empleados</PageTitle>
      <Table head={["Legajo", "Nombre", "Puesto", "Teléfono", "Propiedades", "Acceso", ""]} empty="Agregá el primer empleado para empezar.">
        {data.employees.map((e) => (
          <tr key={e.id} className={e.active ? "" : "text-soft"}>
            <td>{e.employee_code}</td>
            <td><b>{fullName(e)}</b>{!e.active && <><br />Inactivo</>}</td>
            <td>{e.job_title}</td><td className="whitespace-nowrap">{e.phone}</td>
            <td className="max-w-72">{places(e.id).join(", ") || <span className="text-alert">Ninguna: no puede fichar</span>}</td>
            <td>{e.active && <Button kind="link" onClick={() => setAccess(e)}>{e.profile_id ? "Nueva contraseña" : "Crear acceso"}</Button>}</td>
            <td><div className="flex flex-wrap gap-x-4 gap-y-1">
              <Button kind="link" onClick={() => setEditing(e)}>Editar</Button>
              <Link className="underline underline-offset-2" href={`/admin/horarios?empleado=${e.id}`}>Horario</Link>
              <Link className="underline underline-offset-2" href={`/admin/asistencia?empleado=${e.id}`}>Historial</Link></div></td>
          </tr>))}
      </Table>
      {editing && <EmployeeForm employee={editing === "new" ? null : editing} properties={data.properties}
        assigned={editing === "new" ? [] : data.assignments.filter((a) => a.employee_id === editing.id).map((a) => a.property_id)}
        onClose={() => { setEditing(null); reload(); }} onCreated={(e) => { setEditing(null); setAccess(e); reload(); }} />}
      {access && <AccessForm employee={access} onClose={() => { setAccess(null); reload(); }} />}
    </>
  );
}

function EmployeeForm({ employee, properties, assigned, onClose, onCreated }: {
  employee: Employee | null; properties: Property[]; assigned: string[]; onClose: () => void; onCreated: (e: Employee) => void;
}) {
  // Si algo falla después de crear la ficha, el segundo intento la edita en vez de duplicarla.
  const [saved, setSaved] = useState(employee);
  async function save(form: FormData) {
    const text = (name: string) => String(form.get(name) ?? "").trim();
    const values = {
      ...(saved?.profile_id ? {} : { employee_code: text("employee_code").toUpperCase() }),
      first_name: text("first_name"), last_name: text("last_name"), phone: text("phone") || null, job_title: text("job_title") || null,
      ...(saved ? { active: form.get("active") === "on" } : {}),
    };
    const db = await supabase();
    const [row] = await ok<Employee[]>(saved
      ? db.from("employees").update(values).eq("id", saved.id).select()
      : db.from("employees").insert(values).select());
    setSaved(row);
    const chosen = form.getAll("property").map(String);
    const removed = assigned.filter((id) => !chosen.includes(id));
    const added = chosen.filter((id) => !assigned.includes(id));
    if (removed.length) await ok(db.from("employee_properties").delete().eq("employee_id", row.id).in("property_id", removed));
    if (added.length) await ok(db.from("employee_properties").upsert(added.map((property_id) => ({ employee_id: row.id, property_id })), { ignoreDuplicates: true, onConflict: "employee_id,property_id" }));
    if (!employee) return onCreated(row);
    onClose();
  }
  const shown = properties.filter((p) => p.active || assigned.includes(p.id));
  return (
    <Modal title={employee ? "Editar empleado" : "Agregar empleado"} onClose={onClose}>
      <SaveForm label={employee ? "Guardar cambios" : "Agregar empleado"} onSave={save} onDone={() => {}}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nombre"><input name="first_name" required defaultValue={employee?.first_name} /></Field>
          <Field label="Apellido"><input name="last_name" required defaultValue={employee?.last_name} /></Field>
          <Field label="Legajo" hint={employee?.profile_id ? "Es su usuario; ya no se puede cambiar." : "Será su usuario para ingresar. Ejemplo: 1001"}>
            <input name="employee_code" required pattern="[0-9A-Za-z\-]{1,20}" title="Letras, números o guiones, sin espacios" disabled={!!employee?.profile_id} defaultValue={employee?.employee_code} /></Field>
          <Field label="Puesto"><input name="job_title" defaultValue={employee?.job_title ?? ""} /></Field>
          <Field label="Teléfono"><input name="phone" type="tel" defaultValue={employee?.phone ?? ""} /></Field>
        </div>
        <fieldset><legend className="mb-1 font-bold">Dónde puede fichar</legend>
          {shown.length === 0 && <p className="text-soft">Todavía no hay propiedades. Podés asignarlas después.</p>}
          <div className="grid gap-x-4 sm:grid-cols-2">{shown.map((p) => (
            <label key={p.id} className="flex items-center gap-2 py-1.5"><input type="checkbox" name="property" value={p.id} defaultChecked={assigned.includes(p.id)} />{p.name}</label>))}</div>
        </fieldset>
        {employee && <label className="flex items-start gap-2 border-t border-line pt-4"><input type="checkbox" name="active" defaultChecked={employee.active} />
          <span><b>Empleado activo</b><br /><span className="text-sm text-soft">Si lo desactivás, no podrá ingresar y se quitarán sus turnos desde mañana. Su historial se conserva.</span></span></label>}
      </SaveForm>
    </Modal>
  );
}

function AccessForm({ employee, onClose }: { employee: Employee; onClose: () => void }) {
  const [password] = useState(() => String(crypto.getRandomValues(new Uint32Array(1))[0] % 900000 + 100000));
  const [done, setDone] = useState<string | null>(null);
  return (
    <Modal title={employee.profile_id ? "Nueva contraseña" : "Crear acceso"} onClose={onClose}>
      {done ? (
        <div className="flex flex-col gap-4">
          <p>Dale estos datos a <b>{employee.first_name}</b>. La contraseña no se vuelve a mostrar.</p>
          <dl className="rounded-md bg-mist p-5 text-2xl"><dt className="text-base text-soft">Legajo</dt><dd className="mb-3 font-extrabold">{employee.employee_code}</dd>
            <dt className="text-base text-soft">Contraseña</dt><dd className="font-extrabold">{done}</dd></dl>
          <p className="text-soft">Al ingresar, la app le pedirá elegir una propia.</p>
          <Button kind="main" onClick={onClose}>Listo</Button>
        </div>
      ) : (
        <SaveForm label={employee.profile_id ? "Cambiar contraseña" : "Crear acceso"} onDone={() => {}}
          extra={!employee.profile_id && <Button onClick={onClose}>Más tarde</Button>}
          onSave={async (form) => { const p = String(form.get("password")); await saveAccount(employee.id, p); setDone(p); }}>
          <p>{employee.profile_id ? <>La contraseña actual de <b>{fullName(employee)}</b> dejará de funcionar.</> : <><b>{fullName(employee)}</b> ingresará con el legajo <b>{employee.employee_code}</b> y esta contraseña.</>}</p>
          <Field label="Contraseña provisoria"><input name="password" required minLength={6} maxLength={72} defaultValue={password} autoComplete="off" /></Field>
        </SaveForm>)}
    </Modal>
  );
}
