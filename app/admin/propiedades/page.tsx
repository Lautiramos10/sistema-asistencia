"use client";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { useLoad } from "@/components/use-load";
import { Alert, Busy, Button, Field, fullName, Modal, PageTitle, SaveForm, Table } from "@/components/ui";
import { all, explain, loadCatalog, ok, rpc, type Property } from "@/lib/db";
import { locate } from "@/lib/geo";
import { supabase } from "@/lib/supabase";
import { dayOf, fmtDay } from "@/lib/time";

type Qr = { property_id: string; token: string; created_at: string };

export default function PropertiesPage() {
  const { data, error, loading, reload } = useLoad(async () => {
    const db = await supabase();
    const [catalog, codes, assignments] = await Promise.all([loadCatalog(),
      ok<Qr[]>(db.from("property_qr_codes").select("property_id,token,created_at").is("revoked_at", null)),
      all<{ employee_id: string; property_id: string }>((a, b) => db.from("employee_properties").select("employee_id,property_id").order("employee_id").order("property_id").range(a, b))]);
    return { ...catalog, codes, assignments };
  }, "properties");
  const [editing, setEditing] = useState<Property | "new" | null>(null);
  const [showing, setShowing] = useState<Property | null>(null);
  if (loading && !data) return <Busy />;
  if (error || !data) return <Alert>{error}</Alert>;
  const people = (id: string) => data.assignments.filter((a) => a.property_id === id).map((a) => data.employees.find((e) => e.id === a.employee_id)).filter((e) => e?.active).map(fullName).sort();
  return (
    <>
      <PageTitle actions={<Button kind="main" onClick={() => setEditing("new")}>Agregar propiedad</Button>}>Propiedades</PageTitle>
      <Table head={["Nombre", "Dirección", "Radio", "Empleados asignados", ""]} empty="Agregá la primera propiedad para generar su código QR.">
        {data.properties.map((p) => (
          <tr key={p.id} className={p.active ? "" : "text-soft"}>
            <td><b>{p.name}</b>{!p.active && <><br />Inactiva</>}</td>
            <td>{p.address}<br /><a className="underline underline-offset-2" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${p.latitude},${p.longitude}`}>Ver en el mapa</a></td>
            <td className="whitespace-nowrap">{p.radius_m} m</td>
            <td className="max-w-80">{people(p.id).join("; ") || "Ninguno"}</td>
            <td><div className="flex flex-wrap gap-x-4 gap-y-1"><Button kind="link" onClick={() => setEditing(p)}>Editar</Button>{p.active && <Button kind="link" onClick={() => setShowing(p)}>Código QR</Button>}</div></td>
          </tr>))}
      </Table>
      {editing && <PropertyForm property={editing === "new" ? null : editing} onClose={() => { setEditing(null); reload(); }}
        onCreated={(p) => { setEditing(null); setShowing(p); reload(); }} />}
      {showing && <QrPoster property={showing} code={data.codes.find((c) => c.property_id === showing.id)} onClose={() => setShowing(null)} onChange={reload} />}
    </>
  );
}

function PropertyForm({ property, onClose, onCreated }: { property: Property | null; onClose: () => void; onCreated: (p: Property) => void }) {
  const [point, setPoint] = useState(property ? `${property.latitude}, ${property.longitude}` : "");
  const [radius, setRadius] = useState(property?.radius_m ?? 100);
  const [note, setNote] = useState("");
  async function useHere() {
    setNote("Buscando tu ubicación…");
    try {
      const fix = await locate();
      setPoint(`${fix.latitude.toFixed(6)}, ${fix.longitude.toFixed(6)}`);
      setNote(`Ubicación tomada con un margen de ${Math.round(fix.accuracy)} m.${fix.accuracy > 50 ? " Es poco precisa: probá al aire libre, desde el celular." : ""}`);
    } catch { setNote("No se pudo leer tu ubicación. Revisá el permiso o pegá las coordenadas."); }
  }
  async function save(form: FormData) {
    const match = point.trim().match(/^(-?\d{1,2}(?:\.\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:\.\d+)?)$/);
    if (!match) throw new Error("Las coordenadas deben tener este formato: 39.739236, -104.990251");
    const values = {
      name: String(form.get("name")).trim(), address: String(form.get("address")).trim(),
      latitude: Number(match[1]), longitude: Number(match[2]), radius_m: radius, max_accuracy_m: Number(form.get("max_accuracy_m")),
      ...(property ? { active: form.get("active") === "on" } : {}),
    };
    const db = await supabase();
    const [row] = await ok<Property[]>(property ? db.from("properties").update(values).eq("id", property.id).select() : db.from("properties").insert(values).select());
    if (property) return onClose();
    await rpc("rotate_property_qr", { p_property_id: row.id });
    onCreated(row);
  }
  return (
    <Modal title={property ? "Editar propiedad" : "Agregar propiedad"} onClose={onClose}>
      <SaveForm label={property ? "Guardar cambios" : "Agregar propiedad"} onSave={save} onDone={() => {}}>
        <Field label="Nombre" hint="Es lo que verán los empleados. Ejemplo: Maple St 1200"><input name="name" required defaultValue={property?.name} /></Field>
        <Field label="Dirección"><input name="address" required defaultValue={property?.address} /></Field>
        <div>
          <Field label="Coordenadas" hint="En Google Maps, hacé clic derecho sobre la entrada del edificio y tocá los números para copiarlos.">
            <input value={point} onChange={(e) => setPoint(e.target.value)} required placeholder="39.739236, -104.990251" inputMode="text" /></Field>
          <Button className="mt-2" onClick={useHere}>Usar mi ubicación actual</Button>
          {note && <p role="status" className="mt-2 text-soft">{note}</p>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Radio permitido, en metros" hint={`Unos ${Math.round(radius * 3.28084)} pies. Recomendado: 100.`}><input type="number" min={20} max={1000} required value={radius} onChange={(e) => setRadius(Number(e.target.value))} /></Field>
          <Field label="Margen máximo del GPS, en metros" hint="Subilo si adentro del edificio se rechaza mucho."><input name="max_accuracy_m" type="number" min={10} max={500} required defaultValue={property?.max_accuracy_m ?? 100} /></Field>
        </div>
        {property && <label className="flex items-start gap-2 border-t border-line pt-4"><input type="checkbox" name="active" defaultChecked={property.active} />
          <span><b>Propiedad activa</b><br /><span className="text-sm text-soft">Si la desactivás, nadie podrá fichar ahí. Su historial se conserva.</span></span></label>}
      </SaveForm>
    </Modal>
  );
}

function QrPoster({ property, code, onClose, onChange }: { property: Property; code?: Qr; onClose: () => void; onChange: () => void }) {
  const [image, setImage] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const token = code?.token;
  useEffect(() => {
    if (!token) return;
    let live = true;
    QRCode.toString(`${location.origin}/fichar#${token}`, { type: "svg", errorCorrectionLevel: "M", margin: 2 })
      .then((svg) => { if (live) setImage(`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`); });
    return () => { live = false; };
  }, [token]);
  async function rotate() {
    setError("");
    try { await rpc("rotate_property_qr", { p_property_id: property.id }); setAsking(false); onChange(); }
    catch (e) { setError(explain(e)); }
  }
  return (
    <Modal title="Cartel con código QR" onClose={onClose}>
      {error && <Alert>{error}</Alert>}
      {token ? (
        <div className="print-area flex flex-col items-center gap-3 bg-white py-2 text-center">
          <p className="text-3xl font-extrabold print:text-6xl">{property.name}</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {image && <img src={image} alt={`Código QR de ${property.name}`} className="w-72 print:w-[14cm]" />}
          <p className="text-xl font-bold print:text-4xl">Fiche al entrar y al salir</p>
          <p className="print:text-2xl">Abra la aplicación Asistencia, toque «Fichar» y apunte a este código.</p>
        </div>) : <p>Esta propiedad todavía no tiene código.</p>}
      <div className="mt-5 flex flex-wrap items-center gap-3">
        {token && <Button kind="main" onClick={() => print()}>Imprimir cartel</Button>}
        {!token ? <Button kind="main" onClick={rotate}>Generar código</Button>
          : !asking ? <Button onClick={() => setAsking(true)}>Reemplazar código</Button>
          : <div className="w-full rounded-md bg-alert-bg p-4"><p className="mb-3">El cartel impreso dejará de funcionar en el acto. Vas a tener que imprimir y colocar el nuevo.</p>
              <div className="flex gap-3"><Button kind="danger" onClick={rotate}>Reemplazar ahora</Button><Button onClick={() => setAsking(false)}>Cancelar</Button></div></div>}
      </div>
      {code && <p className="mt-3 text-sm text-soft">Código generado el {fmtDay(dayOf(code.created_at))}.</p>}
    </Modal>
  );
}
