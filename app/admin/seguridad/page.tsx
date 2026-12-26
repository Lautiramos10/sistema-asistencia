"use client";
import { useState } from "react";
import { useLoad } from "@/components/use-load";
import { Alert, Busy, Button, Field, fullName, PageTitle, SaveForm, Table } from "@/components/ui";
import { loadCatalog, ok } from "@/lib/db";
import { supabase } from "@/lib/supabase";
import { dayOf, fmtDay, fmtTime } from "@/lib/time";

type Audit = { id: number; created_at: string; actor_id: string | null; table_name: string; action: string; old_data: Row | null; new_data: Row | null };
type Row = Record<string, unknown>;
type Shared = { device_key: string; employee_ids: string[]; last_seen_at: string };
const TABLES: Record<string, string> = {
  profiles: "Cuenta", employees: "Empleado", properties: "Propiedad", employee_properties: "Propiedad asignada", property_qr_codes: "Código QR",
  schedule_versions: "Horario habitual", weekly_shifts: "Turno semanal", schedule_exceptions: "Cambio puntual", exception_shifts: "Turno puntual",
};
const ACTIONS: Record<string, string> = { insert: "Alta", update: "Cambio", delete: "Baja" };
const PAGE = 50;

export default function SecurityPage() {
  return (<><PageTitle>Seguridad</PageTitle><div className="flex flex-col gap-12"><SecondFactor /><Password /><SharedPhones /><AuditLog /></div></>);
}

function SecondFactor() {
  const [enroll, setEnroll] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [error, setError] = useState("");
  const { data, reload } = useLoad(async () => {
    const { data, error } = await (await supabase()).auth.mfa.listFactors();
    if (error) throw error;
    return { on: data.totp.length > 0, pending: data.all.filter((f) => f.status === "unverified") };
  }, "mfa");
  async function start() {
    setError("");
    const { mfa } = (await supabase()).auth;
    for (const f of data?.pending ?? []) await mfa.unenroll({ factorId: f.id });   // intentos abandonados
    const { data: created, error } = await mfa.enroll({ factorType: "totp", friendlyName: `Administrador ${Date.now()}` });
    if (error) return setError("No se pudo iniciar. Probá de nuevo.");
    setEnroll({ id: created.id, qr: created.totp.qr_code, secret: created.totp.secret });
  }
  return (
    <section className="max-w-2xl"><h2 className="mb-2 text-xl font-extrabold">Segundo factor</h2>
      {error && <Alert>{error}</Alert>}
      {!data ? <Busy /> : data.on ? <p><b className="text-spruce">Activado.</b> Para ingresar se pide tu contraseña y un código de tu app de autenticación.</p>
        : !enroll ? <><p className="mb-3">Tu cuenta ve y cambia todo. Protegela con un código que genera tu celular, además de la contraseña. Necesitás una app como Google Authenticator o Microsoft Authenticator.</p><Button kind="main" onClick={start}>Activar segundo factor</Button></>
        : <SaveForm label="Confirmar y activar" onDone={() => { setEnroll(null); reload(); }} onSave={async (form) => {
            const { error } = await (await supabase()).auth.mfa.challengeAndVerify({ factorId: enroll.id, code: String(form.get("code")).replace(/\s/g, "") });
            if (error) throw new Error("El código no es correcto o ya venció. Probá con el siguiente.");
          }}>
            <p>1. Escaneá este código con tu app de autenticación.</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={enroll.qr} alt="Código QR para la app de autenticación" className="w-56 bg-white" />
            <p>¿No podés escanearlo? Escribí esta clave en la app y guardala en un lugar seguro: <code className="break-all font-bold">{enroll.secret}</code></p>
            <Field label="2. Escribí el código de 6 dígitos que aparece"><input name="code" required inputMode="numeric" autoComplete="one-time-code" /></Field>
          </SaveForm>}
    </section>
  );
}

function Password() {
  const [done, setDone] = useState(false);
  return (
    <details className="max-w-2xl"><summary className="text-xl font-extrabold">Cambiar mi contraseña</summary>
      <div className="mt-4">{done ? <p role="status">Contraseña cambiada.</p> : <SaveForm label="Cambiar contraseña" onDone={() => setDone(true)} onSave={async (form) => {
        const { error } = await (await supabase()).auth.updateUser({ password: String(form.get("password")) });
        if (error) throw new Error(error.code === "same_password" ? "Es igual a la actual." : error.code === "weak_password" ? "Es muy simple. Elegí otra." : error.message);
      }}><Field label="Contraseña nueva, de 10 caracteres o más"><input type="password" name="password" required minLength={10} maxLength={72} autoComplete="new-password" /></Field></SaveForm>}</div>
    </details>
  );
}

function SharedPhones() {
  const { data, error } = useLoad(async () => {
    const [{ employees }, shared] = await Promise.all([loadCatalog(), supabase().then((db) => ok<Shared[]>(db.from("shared_devices").select("*")))]);
    return { employees, shared };
  }, "shared");
  return (
    <section><h2 className="mb-2 text-xl font-extrabold">Celulares usados por más de una persona</h2>
      {error ? <Alert>{error}</Alert> : !data ? <Busy /> : <Table head={["Empleados", "Último uso"]} empty="Ninguno.">
        {data.shared.map((d) => <tr key={d.device_key}><td>{d.employee_ids.map((id) => fullName(data.employees.find((e) => e.id === id))).join("; ")}</td><td>{fmtDay(dayOf(d.last_seen_at))}</td></tr>)}</Table>}
    </section>
  );
}

function AuditLog() {
  const [page, setPage] = useState(0);
  const { data, error } = useLoad(async () => {
    const db = await supabase();
    const [catalog, rows] = await Promise.all([loadCatalog(), ok<Audit[]>(db.from("audit_log").select("*").order("id", { ascending: false }).range(page * PAGE, page * PAGE + PAGE - 1))]);
    return { ...catalog, rows };
  }, String(page));
  const about = (row: Row) => {
    const e = data?.employees.find((x) => x.id === (row.employee_id ?? row.id) || (x.profile_id && x.profile_id === row.id)), p = data?.properties.find((x) => x.id === (row.property_id ?? row.id));
    return [e && fullName(e), p?.name, row.exception_date && fmtDay(String(row.exception_date)), row.valid_from && `desde el ${fmtDay(String(row.valid_from))}`].filter(Boolean).join(", ");
  };
  const changes = (a: Audit) => a.action !== "update" ? "" : Object.keys(a.new_data ?? {}).filter((k) => JSON.stringify(a.old_data?.[k]) !== JSON.stringify(a.new_data?.[k]))
    .map((k) => `${FIELDS[k] ?? k}: ${show(a.old_data?.[k])} a ${show(a.new_data?.[k])}`).join("; ");
  return (
    <section><h2 className="mb-2 text-xl font-extrabold">Cambios administrativos</h2>
      {error ? <Alert>{error}</Alert> : !data ? <Busy /> : <>
        <Table head={["Fecha", "Qué", "Sobre", "Detalle"]} empty="Todavía no hay cambios.">
          {data.rows.map((a) => <tr key={a.id}><td className="whitespace-nowrap">{fmtDay(dayOf(a.created_at))}, {fmtTime(a.created_at)}</td><td>{ACTIONS[a.action]}: {TABLES[a.table_name] ?? a.table_name}{!a.actor_id && <><br /><span className="text-sm text-soft">hecho por el sistema</span></>}</td><td>{about((a.new_data ?? a.old_data)!)}</td><td className="max-w-md break-words">{changes(a)}</td></tr>)}
        </Table>
        <div className="mt-4 flex gap-2"><Button disabled={page === 0} onClick={() => setPage(page - 1)}>Más nuevos</Button><Button disabled={data.rows.length < PAGE} onClick={() => setPage(page + 1)}>Más viejos</Button></div></>}
    </section>
  );
}
const FIELDS: Record<string, string> = { active: "activo", first_name: "nombre", last_name: "apellido", phone: "teléfono", job_title: "puesto", name: "nombre", address: "dirección", latitude: "latitud", longitude: "longitud", radius_m: "radio", max_accuracy_m: "margen del GPS", revoked_at: "anulado", profile_id: "acceso", must_change_password: "debe cambiar la contraseña", role: "rol", employee_code: "legajo" };
const show = (v: unknown) => (v === true ? "sí" : v === false ? "no" : v == null || v === "" ? "vacío" : String(v));
