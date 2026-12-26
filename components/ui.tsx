"use client";
import { useEffect, useRef, useState, type ComponentProps, type FormEvent, type ReactNode } from "react";
import { explain, type Employee, type Property } from "@/lib/db";

const kinds = {
  main: "bg-spruce text-white hover:bg-spruce-deep",
  plain: "border-[1.5px] border-ink hover:bg-mist",
  danger: "bg-alert text-white",
  link: "!min-h-0 !px-0 !py-0 underline underline-offset-2 hover:no-underline",
};
export function Button({ kind = "plain", className = "", ...props }: ComponentProps<"button"> & { kind?: keyof typeof kinds }) {
  return <button type="button" {...props} className={`min-h-11 rounded-md px-4 font-bold disabled:opacity-50 ${kinds[kind]} ${className}`} />;
}

/** Botón para una acción suelta: espera, avisa si falla y no deja tocar dos veces. */
export function ActionButton({ action, onDone, ...props }: Omit<ComponentProps<typeof Button>, "onClick"> & { action: () => Promise<unknown>; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <span className="flex flex-col gap-2">
      <Button {...props} disabled={busy} onClick={async () => {
        setBusy(true); setError("");
        try { await action(); onDone(); } catch (e) { setError(explain(e)); setBusy(false); }
      }} />
      {error && <Alert>{error}</Alert>}
    </span>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="block"><span className="mb-1 block font-bold">{label}</span>{children}{hint && <span className="mt-1 block text-sm text-soft">{hint}</span>}</label>;
}

export function Alert({ children }: { children: ReactNode }) {
  return <p role="alert" className="rounded-md bg-alert-bg px-4 py-3 text-alert">{children}</p>;
}

export function PageTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <h1 className="text-3xl font-extrabold">{children}</h1>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </header>
  );
}

/** Tabla que en el celular se desplaza de costado dentro de su propio marco. */
export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: ReactNode }) {
  const isEmpty = Array.isArray(children) && children.length === 0;
  if (isEmpty) return <p className="border-t-2 border-ink py-6 text-soft">{empty ?? "No hay datos para mostrar."}</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-t-2 border-ink text-left [&_td]:border-b [&_td]:border-line [&_td]:px-3 [&_td]:py-2.5 [&_td]:align-top [&_td:first-child]:pl-0 [&_th]:whitespace-nowrap [&_th]:border-b [&_th]:border-line [&_th]:px-3 [&_th]:py-2 [&_th]:font-normal [&_th]:text-soft [&_th:first-child]:pl-0">
        <thead><tr>{head.map((h, i) => <th key={i} scope="col">{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); }, []);
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { if (e.target === e.currentTarget) { e.preventDefault(); onClose(); } }}
      className={`m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-lg p-6 text-ink ${wide ? "max-w-3xl" : "max-w-lg"}`}>
      <div className="mb-5 flex items-start justify-between gap-4">
        <h2 className="text-2xl font-extrabold">{title}</h2>
        <button type="button" onClick={onClose} aria-label="Cerrar" className="-mr-2 -mt-1 min-h-11 min-w-11 text-3xl leading-none">×</button>
      </div>
      {children}
    </dialog>
  );
}

/** Formulario con guardado: bloquea el botón mientras espera y muestra el error si falla. */
export function SaveForm({ onSave, label, onDone, children, extra }: {
  onSave: (form: FormData) => Promise<unknown>; label: string; onDone: () => void; children: ReactNode; extra?: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try { await onSave(form); onDone(); }
    catch (e) { setError(explain(e)); setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      {children}
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap items-center gap-3"><Button kind="main" type="submit" disabled={busy}>{busy ? "Guardando…" : label}</Button>{extra}</div>
    </form>
  );
}

export const fullName = (e?: Employee) => (e ? `${e.last_name}, ${e.first_name}` : "—");

export function PickEmployee({ employees, value, onChange, all: allLabel }: {
  employees: Employee[]; value: string; onChange: (id: string) => void; all?: string;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Empleado">
      {allLabel ? <option value="">{allLabel}</option> : !value && <option value="">Elegí un empleado</option>}
      {employees.map((e) => <option key={e.id} value={e.id}>{fullName(e)}{e.active ? "" : " (inactivo)"}</option>)}
    </select>
  );
}
export function PickProperty({ properties, value, onChange, all: allLabel }: {
  properties: Property[]; value: string; onChange: (id: string) => void; all?: string;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Propiedad" required={!allLabel}>
      <option value="">{allLabel ?? "Elegí una propiedad"}</option>
      {properties.filter((p) => p.active || p.id === value || allLabel).map((p) => <option key={p.id} value={p.id}>{p.name}{p.active ? "" : " (inactiva)"}</option>)}
    </select>
  );
}
export function Dates({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  return (
    <>
      <Field label="Desde"><input type="date" required value={from} max={to} onChange={(e) => e.target.value && onChange(e.target.value, e.target.value > to ? e.target.value : to)} /></Field>
      <Field label="Hasta"><input type="date" required value={to} min={from} onChange={(e) => e.target.value && onChange(e.target.value < from ? e.target.value : from, e.target.value)} /></Field>
    </>
  );
}
export const Filters = ({ children }: { children: ReactNode }) =>
  <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4 lg:max-w-4xl">{children}</div>;
export const Busy = () => <p role="status" className="py-6 text-soft">Cargando…</p>;
