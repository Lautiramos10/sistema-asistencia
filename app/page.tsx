"use client";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { homeFor, Loading, loginEmail, Problem, useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";

const big = "min-h-16 w-full rounded-xl bg-spruce px-6 text-2xl font-bold text-white disabled:opacity-60";
const field = "mt-1 !min-h-14 text-xl";

export default function LoginPage() {
  const { state, refresh } = useSession();
  const router = useRouter();
  const home = homeFor(state);
  const needsCode = state.status === "in" && state.me.role === "admin" && !state.me.is_admin;

  useEffect(() => { if (home && home !== "/") router.replace(home); }, [home, router]);

  if (state.status === "error") return <Problem error={state.error} retry={refresh} />;
  if (state.status === "loading" || (state.status === "in" && !needsCode)) return <Loading />;
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-8 p-6 text-xl">
      <h1 className="text-5xl font-extrabold leading-none text-spruce">Asistencia</h1>
      {needsCode ? <CodeForm /> : <PasswordForm />}
    </main>
  );
}

function PasswordForm() {
  const { refresh } = useSession();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      const { error } = await (await supabase()).auth.signInWithPassword({
        email: loginEmail(String(form.get("user"))), password: String(form.get("password")),
      });
      if (error) {
        setError(error.status === 400 ? "El usuario o la contraseña no coinciden."
          : error.status === 429 ? "Hubo muchos intentos. Espere unos minutos."
          : "No hay conexión. Revise internet e intente de nuevo.");
      } else await refresh();
    } catch { setError("No hay conexión. Revise internet e intente de nuevo."); }
    setBusy(false);
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <label>Legajo o correo
        <input name="user" required autoComplete="username" autoCapitalize="none" autoCorrect="off" className={field} />
      </label>
      <label>Contraseña
        <input name="password" type={show ? "text" : "password"} required autoComplete="current-password" className={field} />
      </label>
      <label className="flex items-center gap-3 text-lg">
        <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} /> Mostrar la contraseña
      </label>
      {error && <p role="alert" className="rounded-lg bg-alert-bg p-4 font-bold text-alert">{error}</p>}
      <button className={big} disabled={busy}>{busy ? "Ingresando…" : "Ingresar"}</button>
      <p className="text-lg text-soft">¿Olvidó la contraseña? Pídale una nueva al administrador.</p>
    </form>
  );
}

function CodeForm() {
  const { refresh, signOut } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code")).replace(/\s/g, "");
    setBusy(true); setError("");
    const { auth } = await supabase();
    const { data } = await auth.mfa.listFactors();
    const factor = data?.totp[0];
    const result = factor && await auth.mfa.challengeAndVerify({ factorId: factor.id, code });
    if (!result || result.error) setError("El código no es correcto o ya venció. Probá con el siguiente.");
    else await refresh();
    setBusy(false);
  }
  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <label>Código de 6 dígitos de tu app de autenticación
        <input name="code" required inputMode="numeric" autoComplete="one-time-code" autoFocus className={field} />
      </label>
      {error && <p role="alert" className="rounded-lg bg-alert-bg p-4 font-bold text-alert">{error}</p>}
      <button className={big} disabled={busy}>Continuar</button>
      <button type="button" className="text-lg underline" onClick={signOut}>Usar otra cuenta</button>
    </form>
  );
}
