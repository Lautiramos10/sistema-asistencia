/** Todo se muestra en hora de Denver, sin importar dónde esté el celular. */
export const TZ = "America/Denver";

const time = new Intl.DateTimeFormat("es-US", { timeZone: TZ, hour: "numeric", minute: "2-digit", hour12: true });
const isoDay = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const clock = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

export const today = () => isoDay.format(new Date());
export const dayOf = (iso: string) => isoDay.format(new Date(iso));
export const fmtTime = (iso: string | null | undefined) => (iso ? time.format(new Date(iso)) : "");

/** Para campos <input type="datetime-local">. */
export const toLocalInput = (iso: string | null) =>
  iso ? `${dayOf(iso)}T${clock.format(new Date(iso))}` : "";
/** Vuelta: PostgreSQL entiende "2026-12-26 08:00 America/Denver" y resuelve el horario de verano. */
export const fromLocalInput = (value: string) => `${value.replace("T", " ")} ${TZ}`;

/* Las fechas "AAAA-MM-DD" se calculan en UTC para que ningún huso las corra de día. */
const utc = (day: string) => new Date(`${day}T00:00:00Z`);
export const addDays = (day: string, n: number) => {
  const d = utc(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** 1 = lunes ... 7 = domingo, igual que en la base. */
export const weekday = (day: string) => utc(day).getUTCDay() || 7;
export const weekStart = (day: string) => addDays(day, 1 - weekday(day));
export const monthStart = (day: string) => `${day.slice(0, 7)}-01`;
export const monthEnd = (day: string) => {
  const d = utc(monthStart(day));
  d.setUTCMonth(d.getUTCMonth() + 1, 0);
  return d.toISOString().slice(0, 10);
};
export const range = (from: string, to: string) => {
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  return days;
};

const fmt = (options: Intl.DateTimeFormatOptions) => {
  const f = new Intl.DateTimeFormat("es-US", { timeZone: "UTC", ...options });
  return (day: string) => f.format(utc(day));
};
export const fmtDay = fmt({ weekday: "short", day: "numeric", month: "short" });
export const fmtDayLong = fmt({ weekday: "long", day: "numeric", month: "long" });
export const fmtMonth = fmt({ month: "long", year: "numeric" });
export const WEEKDAYS = ["", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];

/** "08:00:00" -> "8:00 a.m." */
export const fmtClock = (hms: string | null) => {
  if (!hms) return "";
  const [h, m] = hms.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "a.m." : "p.m."}`;
};
export const fmtShift = (s: { start_time: string | null; end_time: string | null }) =>
  s.start_time && s.end_time ? `${fmtClock(s.start_time)} a ${fmtClock(s.end_time)}`
  : s.start_time ? `Desde las ${fmtClock(s.start_time)}`
  : s.end_time ? `Hasta las ${fmtClock(s.end_time)}` : "Sin hora fija";

export const fmtMinutes = (minutes: number | null | undefined) =>
  minutes == null ? "" : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
