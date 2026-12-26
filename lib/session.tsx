"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ConfigError, supabase } from "./supabase";
import { rpc } from "./db";

type Me = {
  role: "admin" | "employee"; is_admin: boolean; must_change_password: boolean;
  employee_id: string | null; first_name: string | null; employee_active: boolean | null;
};
type State =
  | { status: "loading" } | { status: "error"; error: unknown }
  | { status: "out" } | { status: "in"; me: Me };

const Context = createContext<{ state: State; refresh: () => Promise<void>; signOut: () => Promise<void> } | null>(null);

/** Con legajo se ingresa sin correo: "1001" es 1001@empleados.invalid (mismo formato que worker/index.ts). */
export const loginEmail = (user: string) => {
  const clean = user.trim().toLowerCase();
  return clean.includes("@") ? clean : `${clean}@empleados.invalid`;
};

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>({ status: "loading" });

  const refresh = useCallback(async () => {
    try {
      const db = await supabase();
      const { data, error } = await db.auth.getSession();
      if (error) throw error;
      if (!data.session) return setState({ status: "out" });
      const me = await rpc<Me | null>("my_context");
      if (me) return setState({ status: "in", me });
      await db.auth.signOut({ scope: "local" });
      setState({ status: "out" });
    } catch (error) { setState({ status: "error", error }); }
  }, []);

  useEffect(() => {
    void refresh();
    let stop = () => {};
    supabase().then((db) => {
      const { data } = db.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") setState({ status: "out" }); });
      stop = () => data.subscription.unsubscribe();
    }, () => {});
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    return () => stop();
  }, [refresh]);

  const signOut = useCallback(async () => {
    await (await supabase()).auth.signOut({ scope: "local" });
    setState({ status: "out" });
  }, []);

  return <Context value={{ state, refresh, signOut }}>{children}</Context>;
}

export const useSession = () => useContext(Context)!;

/** A dónde va cada persona según su situación. */
export function homeFor(state: State): string | null {
  if (state.status === "out") return "/";
  if (state.status !== "in") return null;
  const { me } = state;
  if (me.role === "admin") return me.is_admin ? "/admin" : "/";   // "/" pide el segundo factor
  if (me.must_change_password) return "/clave";
  return "/fichar";
}

/** Protege una pantalla. Es comodidad: la seguridad real está en la base de datos. */
export function Guard({ role, children }: { role: "admin" | "employee"; children: ReactNode }) {
  const { state, refresh } = useSession();
  const router = useRouter();
  const path = usePathname();
  const allowed = state.status === "in" &&
    (role === "admin" ? state.me.is_admin : state.me.role === "employee" && !state.me.must_change_password);
  const home = homeFor(state);

  useEffect(() => {
    if (allowed || !home || home === path) return;
    // Si llegó escaneando con la cámara del teléfono, el código espera a que ingrese.
    if (path === "/fichar" && location.hash) sessionStorage.setItem("qr", location.hash.slice(1));
    router.replace(home);
  }, [allowed, home, path, router]);

  if (state.status === "error") return <Problem error={state.error} retry={refresh} />;
  if (!allowed) return <Loading />;
  if (role === "employee" && state.me.employee_active !== true) return <Inactive />;
  return children;
}

export const Loading = () => <p className="p-8 text-lg text-soft" role="status">Cargando…</p>;

function Inactive() {
  const { signOut } = useSession();
  return (
    <main className="mx-auto max-w-md p-6 text-xl">
      <h1 className="text-3xl font-extrabold">Su acceso está desactivado</h1>
      <p className="my-4">Hable con el administrador para volver a usar la aplicación.</p>
      <button className="underline" onClick={signOut}>Cerrar sesión</button>
    </main>
  );
}

export function Problem({ error, retry }: { error: unknown; retry: () => void }) {
  const missing = error instanceof ConfigError ? error.missing : null;
  return (
    <main className="mx-auto max-w-md p-6 text-xl">
      <h1 className="text-3xl font-extrabold">{missing ? "Falta un paso de instalación" : "No hay conexión"}</h1>
      {missing ? (
        <><p className="my-4">Cargá estas variables en Cloudflare y volvé a intentar:</p>
          <ul className="list-disc pl-6 text-base">{missing.map((m) => <li key={m}><code>{m}</code></li>)}</ul></>
      ) : <p className="my-4">Revise que el teléfono tenga internet.</p>}
      <button className="mt-6 min-h-14 w-full rounded-lg bg-spruce px-6 font-bold text-white" onClick={retry}>Intentar de nuevo</button>
    </main>
  );
}
