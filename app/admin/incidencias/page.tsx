"use client";
import { useState } from "react";
import { useLoad } from "@/components/use-load";
import { Alert, Busy, Dates, Field, Filters, fullName, PageTitle, PickEmployee, Table } from "@/components/ui";
import { loadCatalog, loadReport } from "@/lib/db";
import { ISSUES, issuesOf, type IssueType } from "@/lib/issues";
import { addDays, fmtDay, fmtTime, today } from "@/lib/time";

export default function IssuesPage() {
  const [dates, setDates] = useState(() => ({ from: addDays(today(), -6), to: today() }));
  const [employee, setEmployee] = useState("");
  const [type, setType] = useState<IssueType | "">("");
  const catalog = useLoad(loadCatalog, "catalog");
  const { data, error, loading } = useLoad(() => loadReport(dates.from, dates.to, employee || null), `${dates.from}${dates.to}${employee}`);
  const items = (data ?? []).flatMap((row) => issuesOf(row).map((issue) => ({ row, issue }))).reverse();
  const counts = Object.fromEntries((Object.keys(ISSUES) as IssueType[]).map((t) => [t, items.filter((i) => i.issue.type === t).length])) as Record<IssueType, number>;
  const shown = items.filter((i) => !type || i.issue.type === type);
  return (
    <>
      <PageTitle>Incidencias</PageTitle>
      <Filters>
        <Dates {...dates} onChange={(from, to) => setDates({ from, to })} />
        <Field label="Empleado"><PickEmployee employees={catalog.data?.employees ?? []} value={employee} onChange={setEmployee} all="Todos" /></Field>
        <Field label="Tipo"><select value={type} onChange={(e) => setType(e.target.value as IssueType | "")}><option value="">Todos ({items.length})</option>{(Object.keys(ISSUES) as IssueType[]).map((t) => <option key={t} value={t}>{ISSUES[t]} ({counts[t]})</option>)}</select></Field>
      </Filters>
      {error && <Alert>{error}</Alert>}{loading && <Busy />}
      {data && <Table head={["Fecha", "Empleado", "Propiedad", "Incidencia", "Previsto", "Fichado"]} empty="No hay incidencias con estos filtros.">
        {shown.map(({ row, issue }, i) => (
          <tr key={i}><td className="whitespace-nowrap">{fmtDay(row.work_date)}</td><td>{fullName(catalog.data?.employees.find((e) => e.id === row.employee_id))}</td><td>{catalog.data?.properties.find((p) => p.id === row.property_id)?.name}</td>
            <td className={issue.type === "absent" || issue.type === "incomplete" ? "font-bold text-alert" : ""}>{issue.text}</td>
            <td className="whitespace-nowrap">{span(row.start_at, row.end_at)}</td><td className="whitespace-nowrap">{span(row.actual_in, row.actual_out)}</td></tr>))}
      </Table>}
      <p className="mt-6 max-w-prose text-soft">Solo se comparan los turnos con una hora prevista, después de aplicar la tolerancia de cada empleado. Quienes tienen «solo control de presencia» no generan tardanzas ni ausencias.</p>
    </>
  );
}
const span = (a: string | null, b: string | null) => (a || b ? `${fmtTime(a) || "…"} a ${fmtTime(b) || "…"}` : "");
