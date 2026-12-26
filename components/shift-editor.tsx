"use client";
import type { Property, ShiftInput } from "@/lib/db";
import { fmtClock } from "@/lib/time";
import { Button, PickProperty } from "./ui";

export type Draft = { key: string; weekday: number; property_id: string; start: string; end: string };
export const newDraft = (weekday = 0, from?: Partial<Draft>): Draft =>
  ({ key: crypto.randomUUID(), weekday, property_id: from?.property_id ?? "", start: from?.start ?? "", end: from?.end ?? "" });
export const draftOf = (s: { weekday?: number; property_id: string; start_time: string | null; end_time: string | null }) =>
  newDraft(s.weekday, { property_id: s.property_id, start: s.start_time?.slice(0, 5) ?? "", end: s.end_time?.slice(0, 5) ?? "" });

/** Si la salida no es posterior a la entrada, el turno termina al día siguiente. */
const overnight = (d: Draft) => !!d.start && !!d.end && d.end <= d.start;

export const toInput = (d: Draft, weekly: boolean): ShiftInput => ({
  ...(weekly ? { weekday: d.weekday } : {}), property_id: d.property_id,
  start_time: d.start || null, end_time: d.end || null, ends_next_day: overnight(d),
});

export function ShiftRow({ draft, properties, onChange, onRemove }: {
  draft: Draft; properties: Property[]; onChange: (d: Draft) => void; onRemove: () => void;
}) {
  return (
    <div className="grid grid-cols-2 items-end gap-2 py-1.5 sm:grid-cols-[1fr_8.5rem_8.5rem_auto]">
      <div className="col-span-2 sm:col-span-1"><PickProperty properties={properties} value={draft.property_id} onChange={(property_id) => onChange({ ...draft, property_id })} /></div>
      <label className="text-sm text-soft">Entrada<input type="time" value={draft.start} onChange={(e) => onChange({ ...draft, start: e.target.value })} className="text-base text-ink" /></label>
      <label className="text-sm text-soft">Salida<input type="time" value={draft.end} onChange={(e) => onChange({ ...draft, end: e.target.value })} className="text-base text-ink" /></label>
      <Button kind="link" className="!min-h-11" onClick={onRemove}>Quitar</Button>
      {overnight(draft) && <p className="col-span-full text-sm text-soft">Termina a las {fmtClock(draft.end)} del día siguiente.</p>}
    </div>
  );
}
