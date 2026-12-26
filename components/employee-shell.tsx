"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Guard } from "@/lib/session";

const tabs = [["/fichar", "Fichar"], ["/horarios", "Mis horarios"], ["/historial", "Mi historial"]] as const;

export function EmployeeShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  return (
    <Guard role="employee">
      <main className="mx-auto min-h-dvh max-w-lg px-5 pb-32 pt-6 text-xl">{children}</main>
      <nav className="fixed inset-x-0 bottom-0 border-t-2 border-line bg-white pb-[env(safe-area-inset-bottom)]">
        <ul className="mx-auto grid max-w-lg grid-cols-3">
          {tabs.map(([href, label]) => (
            <li key={href}>
              <Link href={href} aria-current={path === href ? "page" : undefined}
                className={`flex min-h-18 items-center justify-center border-t-[6px] px-1 text-center text-lg leading-tight ${path === href ? "border-spruce font-extrabold text-spruce" : "border-transparent"}`}>{label}</Link>
            </li>
          ))}
        </ul>
      </nav>
    </Guard>
  );
}
