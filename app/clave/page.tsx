"use client";
import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { homeFor, Loading, Problem, useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { rpc } from "@/lib/db";

export default function PasswordPage() {
  const { state, refresh } = useSession();
  const router = useRouter();
  const home = homeFor(state);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => { if (home && home !== "/clave") router.replace(home); }, [home, router]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password"));
    setBusy(true); setError("");
    try {
      const { error } = await (await supabase()).auth.updateUser({ password });
      // "same_password" también llega si el cambio anterior se guardó y se cortó internet.
      if (error?.code === "same_password") setError("Elija una contraseña distinta de la que le dieron.");
      else if (error) setError(error.code === "weak_password" ? "Es muy simple. Elija otra." : "No se pudo guardar. Intente de nuevo.");
      else { await rpc("mark_password_changed"); await refresh(); }
    } catch { setError("No hay conexión. Intente de nuevo."); }
    setBusy(false);
  }
  if (state.status === "error") return <Problem error={state.error} retry={refresh} />;
  if (home !== "/clave") return <Loading />;
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 p-6 text-xl">
      <h1 className="text-4xl font-extrabold leading-tight">Elija su contraseña</h1>
      <p>Es la que va a usar de ahora en adelante. Anótela en un lugar seguro.</p>
      <form onSubmit={submit} className="flex flex-col gap-5">
        <label>Contraseña nueva, de 6 caracteres o más
          <input name="password" required minLength={6} maxLength={72} autoComplete="new-password" autoCapitalize="none" className="mt-1 !min-h-14 text-xl" />
        </label>
        {error && <p role="alert" className="rounded-lg bg-alert-bg p-4 font-bold text-alert">{error}</p>}
        <button disabled={busy} className="min-h-16 rounded-xl bg-spruce px-6 text-2xl font-bold text-white disabled:opacity-60">Guardar contraseña</button>
      </form>
    </main>
  );
}
