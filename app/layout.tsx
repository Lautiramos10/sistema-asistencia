import type { Metadata, Viewport } from "next";
import { SessionProvider } from "@/lib/session";
import "./globals.css";

export const metadata: Metadata = {
  title: "Asistencia", description: "Registro de entradas y salidas",
  manifest: "/manifest.webmanifest", robots: "noindex",
  icons: { icon: "/icon-192.png", apple: "/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "Asistencia" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0b5b45" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="es"><body><SessionProvider>{children}</SessionProvider></body></html>;
}
