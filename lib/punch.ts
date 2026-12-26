import { supabase } from "./supabase";
import type { Fix } from "./geo";

export type Punch = {
  ok: boolean; code: string; type?: "in" | "out"; property_name?: string; occurred_at?: string;
  open_since?: string | null; previous_incomplete?: boolean; distance_m?: number | null; accuracy_m?: number | null;
};

function deviceKey() {
  let key = localStorage.getItem("device");
  if (!key) localStorage.setItem("device", (key = crypto.randomUUID()));
  return key;
}

export async function punch(token: string, fix: Fix, requestId: string,
  options: { confirm?: "in" | "out"; newEntry?: boolean } = {}): Promise<Punch> {
  try {
    const { data, error } = await (await supabase()).rpc("clock_punch", {
      p_qr_token: token, p_latitude: fix.latitude, p_longitude: fix.longitude, p_accuracy_m: fix.accuracy,
      p_request_id: requestId, p_device_key: deviceKey(),
      p_confirm: !!options.confirm, p_expected_type: options.confirm ?? null, p_new_entry: !!options.newEntry,
    });
    if (error) return { ok: false, code: /fetch|network|load failed/i.test(error.message) ? "NETWORK" : "SERVER" };
    return data as Punch;
  } catch { return { ok: false, code: "NETWORK" }; }
}

/** El QR contiene la dirección de la app con el código al final: https://.../fichar#codigo */
export const tokenFrom = (text: string) => text.trim().match(/(?:^|#)([0-9a-f]{32})$/)?.[1] ?? null;

const feet = (m: number) => Math.round(m * 3.28084).toLocaleString("es-US");

/** Qué pasó y qué hacer, para mostrar al empleado. */
export function advice(p: Punch): { title: string; text: string } {
  switch (p.code) {
    case "TOO_FAR": return { title: "Está lejos de la propiedad", text: `El teléfono indica que está a ${feet(p.distance_m ?? 0)} pies (${p.distance_m} metros). Acérquese a la entrada e intente de nuevo.` };
    case "LOW_ACCURACY": return { title: "El GPS no es preciso", text: "Salga o acérquese a una ventana, espere unos segundos e intente de nuevo." };
    case "INVALID_LOCATION": case "GEO_UNAVAILABLE": return { title: "No se encontró su ubicación", text: "Encienda la ubicación del teléfono, salga o acérquese a una ventana e intente de nuevo." };
    case "GEO_DENIED": return { title: "Falta el permiso de ubicación", text: "Abra los ajustes del teléfono, busque esta aplicación o su navegador y permita la ubicación. Después intente de nuevo." };
    case "CAMERA": return { title: "No se pudo usar la cámara", text: "Permita el uso de la cámara en los ajustes del teléfono. También puede abrir la cámara normal del teléfono y apuntar al código." };
    case "QR_INVALID": return { title: "Ese código no es de una propiedad", text: "Escanee el cartel de asistencia de la propiedad." };
    case "QR_REVOKED": return { title: "Ese cartel ya no sirve", text: "Fue reemplazado por uno nuevo. Avise al administrador." };
    case "NOT_AUTHORIZED": return { title: "No tiene asignada esta propiedad", text: "Avise al administrador para que la agregue y después intente de nuevo." };
    case "PROPERTY_INACTIVE": return { title: "Esta propiedad está desactivada", text: "Avise al administrador." };
    case "DUPLICATE": return { title: "Ya fichó hace un momento", text: "Su fichaje anterior quedó guardado. No hace falta repetirlo." };
    case "TOO_MANY_ATTEMPTS": return { title: "Hubo muchos intentos seguidos", text: "Espere 10 minutos e intente de nuevo." };
    case "NETWORK": return { title: "No hay internet", text: "Revise la conexión del teléfono e intente de nuevo. Si el fichaje ya se había guardado, no se repetirá." };
    default: return { title: "No se pudo fichar", text: "Intente de nuevo. Si sigue igual, avise al administrador." };
  }
}
