import type { NextConfig } from "next";

// "export" genera archivos estáticos. Cloudflare los entrega sin cargo y sin
// límite; lo único que corre en el servidor es worker/index.ts.
const config: NextConfig = { output: "export", reactStrictMode: true };
export default config;
