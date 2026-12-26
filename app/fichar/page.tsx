"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { EmployeeShell } from "@/components/employee-shell";
import { Scanner } from "@/components/scanner";
import { loadShifts, ok, type Property, type Session, type Shift } from "@/lib/db";
import { locate, type Fix } from "@/lib/geo";
import { advice, punch, tokenFrom, type Punch } from "@/lib/punch";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { dayOf, fmtDayLong, fmtShift, fmtTime, today } from "@/lib/time";

type Step =
  | { name: "home" } | { name: "scan" } | { name: "wait"; text: string }
  | { name: "confirm"; token: string; fix: Fix; preview: Punch; newEntry: boolean }
  | { name: "done"; result: Punch }
  | { name: "problem"; result: Punch; retry: () => void };

const big = "min-h-20 w-full rounded-2xl px-6 text-3xl font-extrabold";
const quiet = "min-h-14 w-full rounded-xl border-2 border-ink px-6 text-xl font-bold";

export default function PunchPage() { return <EmployeeShell><PunchFlow /></EmployeeShell>; }

function PunchFlow() {
  const [step, setStep] = useState<Step>({ name: "home" });
  const location = useRef<Promise<Fix> | null>(null);
  const requestId = useRef("");

  const start = useCallback(() => {
    // La ubicación se empieza a buscar mientras la persona apunta al QR.
    location.current = locate();
    location.current.catch(() => {});
    setStep({ name: "scan" });
  }, []);

  const check = useCallback(async (token: string | null, newEntry = false) => {
    if (!token) return setStep({ name: "problem", result: { ok: false, code: "QR_INVALID" }, retry: start });
    setStep({ name: "wait", text: "Verificando su ubicación…" });
    const again = () => { location.current = null; void check(token, newEntry); };
    let fix: Fix;
    try { fix = await (location.current ??= locate()); }
    catch (code) { return setStep({ name: "problem", result: { ok: false, code: String(code) }, retry: again }); }
    requestId.current = crypto.randomUUID();
    const preview = await punch(token, fix, requestId.current, { newEntry });
    if (preview.ok) setStep({ name: "confirm", token, fix, preview, newEntry });
    else setStep({ name: "problem", result: preview, retry: preview.code.startsWith("QR") ? start : again });
  }, [start]);

  const save = useCallback(async (s: Extract<Step, { name: "confirm" }>) => {
    setStep({ name: "wait", text: "Guardando…" });
    let { fix } = s;
    // Si dejó la pantalla abierta un rato, se vuelve a leer dónde está.
    if (Date.now() - fix.at > 60_000) {
      try { fix = await locate(); }
      catch (code) { return setStep({ name: "problem", result: { ok: false, code: String(code) }, retry: () => void save(s) }); }
    }
    const result = await punch(s.token, fix, requestId.current, { confirm: s.preview.type, newEntry: s.newEntry });
    if (result.ok) { navigator.vibrate?.(200); return setStep({ name: "done", result }); }
    if (result.code === "STATE_CHANGED") return check(s.token);
    // El reintento lleva el mismo identificador: si ya se había guardado, no se duplica.
    setStep({ name: "problem", result, retry: () => void save({ ...s, fix: { ...fix, at: 0 } }) });
  }, [check]);

  // Llegó desde la cámara del teléfono: la dirección ya trae el código.
  useEffect(() => {
    const token = tokenFrom(window.location.hash) ?? tokenFrom(sessionStorage.getItem("qr") ?? "");
    sessionStorage.removeItem("qr");
    if (!token) return;
    history.replaceState(null, "", window.location.pathname);
    queueMicrotask(() => void check(token));
  }, [check]);

  const home = () => setStep({ name: "home" });
  switch (step.name) {
    case "home": return <Home onStart={start} />;
    case "scan": return (
      <section className="flex flex-col gap-5">
        <h1 className="text-3xl font-extrabold">Apunte al código del cartel</h1>
        <Scanner onText={(text) => void check(tokenFrom(text))}
          onFail={() => setStep({ name: "problem", result: { ok: false, code: "CAMERA" }, retry: start })} />
        <button className={quiet} onClick={home}>Cancelar</button>
      </section>
    );
    case "wait": return <p role="status" className="pt-24 text-center text-3xl font-bold">{step.text}</p>;
    case "confirm": return <Confirm step={step} onSave={() => void save(step)} onNewEntry={() => void check(step.token, true)} onCancel={home} />;
    case "done": return <Done result={step.result} onClose={home} />;
    case "problem": {
      const { title, text } = advice(step.result);
      const finished = step.result.code === "DUPLICATE";
      return (
        <section className="flex flex-col gap-6 pt-6">
          <div role="alert" className="flex flex-col gap-3">
            <h1 className={`text-4xl font-extrabold leading-tight ${finished ? "" : "text-alert"}`}>{title}</h1>
            <p className="text-2xl leading-snug">{text}</p>
          </div>
          {!finished && <button className={`${big} bg-spruce text-white`} onClick={step.retry}>Intentar de nuevo</button>}
          <button className={quiet} onClick={home}>Volver al inicio</button>
        </section>
      );
    }
  }
}

function Home({ onStart }: { onStart: () => void }) {
  const { state, signOut } = useSession();
  const [data, setData] = useState<{ open: Session | null; shifts: Shift[]; places: Map<string, string> } | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      const db = await supabase();
      const [open, shifts, properties] = await Promise.all([
        ok<Session[]>(db.from("work_sessions").select("*").eq("status", "open")),
        loadShifts(today(), today()),
        ok<Property[]>(db.from("properties").select("id,name")),
      ]);
      if (live) setData({ open: open[0] ?? null, shifts, places: new Map(properties.map((p) => [p.id, p.name])) });
    })().catch(() => {});
    return () => { live = false; };
  }, []);
  const open = data?.open;
  return (
    <section className="flex flex-col gap-7">
      <header>
        <h1 className="text-4xl font-extrabold">Hola{state.status === "in" && state.me.first_name ? `, ${state.me.first_name}` : ""}</h1>
        <p className="mt-1 text-soft first-letter:uppercase">{fmtDayLong(today())}</p>
      </header>
      {open && (
        <p className="border-l-8 border-spruce pl-4 text-2xl leading-snug">
          Desde {dayOf(open.effective_in) === today() ? "" : "ayer a "}las <b>{fmtTime(open.effective_in)}</b> está trabajando en <b>{data.places.get(open.property_id)}</b>.
        </p>
      )}
      <button onClick={onStart} className="min-h-44 w-full rounded-3xl bg-spruce text-6xl font-extrabold text-white active:bg-spruce-deep">Fichar</button>
      <div>
        <h2 className="text-2xl font-extrabold">Hoy</h2>
        {!data ? <p className="text-soft">Cargando…</p>
          : data.shifts.length === 0 ? <p className="mt-1">No hay un turno cargado. Puede fichar igual.</p>
          : <ul>{data.shifts.map((s) => (
              <li key={s.shift_id} className="border-b-2 border-line py-3"><b>{data.places.get(s.property_id)}</b><br />{fmtShift(s)}</li>))}</ul>}
      </div>
      <button className="self-start text-lg text-soft underline" onClick={signOut}>Cerrar sesión</button>
    </section>
  );
}

const colors = { in: "bg-spruce text-white", out: "bg-aspen text-ink" };

function Confirm({ step, onSave, onNewEntry, onCancel }: {
  step: Extract<Step, { name: "confirm" }>; onSave: () => void; onNewEntry: () => void; onCancel: () => void;
}) {
  const { preview } = step;
  const type = preview.type!;
  const fromYesterday = preview.open_since && dayOf(preview.open_since) !== today();
  return (
    <section className="flex flex-col gap-6">
      <div className={`rounded-3xl p-6 ${colors[type]}`}>
        <h1 className="text-6xl font-extrabold">{type === "in" ? "Entrada" : "Salida"}</h1>
        <p className="mt-2 text-3xl">{preview.property_name}</p>
      </div>
      {type === "out" && <p className="text-2xl">Hora de entrada{fromYesterday ? ", ayer" : ""}: <b>{fmtTime(preview.open_since)}</b></p>}
      {preview.previous_incomplete && (
        <p className="border-l-8 border-aspen pl-4 text-xl">La vez anterior no fichó la salida. Avise al administrador a qué hora se fue.</p>
      )}
      <button className={`${big} ${colors[type]}`} onClick={onSave}>{type === "in" ? "Confirmar entrada" : "Confirmar salida"}</button>
      {fromYesterday && <button className={quiet} onClick={onNewEntry}>No es una salida: estoy entrando</button>}
      <button className={quiet} onClick={onCancel}>Cancelar</button>
    </section>
  );
}

function Done({ result, onClose }: { result: Punch; onClose: () => void }) {
  const type = result.type!;
  return (
    <section role="status" className="flex flex-col gap-6">
      <div className={`stamp rounded-3xl p-6 ${colors[type]}`}>
        <h1 className="text-3xl font-extrabold">{type === "in" ? "Entrada guardada" : "Salida guardada"}</h1>
        <p className="mt-4 whitespace-nowrap text-6xl font-extrabold leading-none">{fmtTime(result.occurred_at)}</p>
        <p className="mt-4 text-3xl">{result.property_name}</p>
      </div>
      <p className="text-2xl">{type === "in" ? "Listo. Cuando se vaya, fiche la salida con el mismo cartel." : "Listo. Ya puede irse."}</p>
      <button className={quiet} onClick={onClose}>Volver al inicio</button>
    </section>
  );
}
