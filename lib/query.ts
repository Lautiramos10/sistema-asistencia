/** Lee un parámetro de la dirección (?empleado=...). Solo se usa ya en el navegador. */
export const param = (name: string) => (typeof window === "undefined" ? "" : new URLSearchParams(location.search).get(name) ?? "");
