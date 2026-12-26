"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Guard, useSession } from "@/lib/session";

const sections = [
  ["/admin", "Inicio"], ["/admin/empleados", "Empleados"], ["/admin/propiedades", "Propiedades"],
  ["/admin/horarios", "Horarios"], ["/admin/asistencia", "Asistencia"], ["/admin/incidencias", "Incidencias"],
  ["/admin/reportes", "Reportes"], ["/admin/seguridad", "Seguridad"],
] as const;

export default function AdminLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const { signOut } = useSession();
  const [open, setOpen] = useState(false);
  return (
    <Guard role="admin">
      <div className="lg:grid lg:min-h-dvh lg:grid-cols-[13.5rem_1fr]">
        <div className="bg-spruce-deep text-white">
          <div className="flex items-center justify-between px-4 py-3 lg:block lg:px-5 lg:pt-6">
            <span className="text-2xl font-extrabold">Asistencia</span>
            <button className="min-h-11 px-3 font-bold lg:hidden" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Cerrar" : "Menú"}</button>
          </div>
          <nav className={`${open ? "block" : "hidden"} pb-4 lg:sticky lg:top-0 lg:block lg:pt-4`}>
            <ul>{sections.map(([href, label]) => (
              <li key={href}><Link href={href} onClick={() => setOpen(false)} aria-current={path === href ? "page" : undefined}
                className={`block border-l-[6px] px-4 py-2.5 text-lg ${path === href ? "border-aspen bg-spruce font-extrabold" : "border-transparent hover:bg-spruce"}`}>{label}</Link></li>))}</ul>
            <button className="mt-4 px-5 py-2 underline underline-offset-2" onClick={signOut}>Cerrar sesión</button>
          </nav>
        </div>
        <main className="min-w-0 px-4 py-6 lg:px-10 lg:py-8">{children}</main>
      </div>
    </Guard>
  );
}
