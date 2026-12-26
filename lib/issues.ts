import type { ReportRow } from "./db";
import { fmtMinutes } from "./time";

export const ISSUES = {
  late: "Llegada tarde", early_out: "Salida anticipada", absent: "Ausencia", incomplete: "Falta la salida",
  unplanned: "No planificado", early_in: "Llegada anticipada", late_out: "Salida posterior",
} as const;
export type IssueType = keyof typeof ISSUES;

const amount = (m: number) => (m < 60 ? `${m} min` : fmtMinutes(m));

/** Traduce una fila del reporte a incidencias. La base ya decidió qué corresponde. */
export function issuesOf(row: ReportRow): { type: IssueType; text: string }[] {
  const list: { type: IssueType; text: string }[] = [];
  const add = (type: IssueType, minutes?: number) =>
    list.push({ type, text: ISSUES[type] + (minutes ? `: ${amount(minutes)}` : "") });
  if (row.absent) add("absent");
  if (row.late_minutes) add("late", row.late_minutes);
  if (row.early_out_minutes) add("early_out", row.early_out_minutes);
  if (row.incomplete) add("incomplete");
  if (row.kind === "unplanned") add("unplanned");
  if (row.early_in_minutes) add("early_in", row.early_in_minutes);
  if (row.late_out_minutes) add("late_out", row.late_out_minutes);
  return list;
}
