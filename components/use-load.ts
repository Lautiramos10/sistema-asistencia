"use client";
import { useCallback, useEffect, useState } from "react";
import { explain } from "@/lib/db";

/** Carga datos y los vuelve a pedir cuando cambia la clave o se llama a reload. */
export function useLoad<T>(load: () => Promise<T>, key: string) {
  const [result, setResult] = useState<{ key: string; data?: T; error?: string } | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    let live = true;
    load().then((data) => { if (live) setResult({ key, data }); },
      (error) => { if (live) setResult({ key, error: explain(error) }); });
    return () => { live = false; };
    // "load" cambia en cada render; lo que define la consulta es "key".
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, turn]);
  const reload = useCallback(() => setTurn((t) => t + 1), []);
  const current = result?.key === key ? result : null;
  return { data: current?.data, error: current?.error, loading: !current, reload };
}
