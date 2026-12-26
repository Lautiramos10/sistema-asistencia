# Asistencia

Registro de entradas y salidas con QR y GPS. Next.js (exportado como archivos estáticos) + un Worker de Cloudflare + Supabase.

## Dónde está cada cosa

| Carpeta | Qué hay |
| --- | --- |
| `supabase/` | Scripts SQL, en orden: 001, 002 (pruebas), 003 y 004 |
| `worker/index.ts` | Único código de servidor: configuración y alta de cuentas |
| `app/fichar`, `app/horarios`, `app/historial` | Pantallas del empleado |
| `app/admin/` | Panel administrativo, una carpeta por sección |
| `lib/` | Conexión, fechas en hora de Denver, GPS, mensajes, CSV |
| `components/` | Cámara, tablas, formularios y ventanas |
| `.github/workflows/respaldo.yml` | Copia de seguridad diaria |

Las reglas del negocio (qué fichaje es válido, tardanzas, ausencias, permisos) están en los scripts SQL, no en las pantallas.

## Publicación

Cloudflare publica solo con cada cambio en GitHub. Comando de compilación: `npm run build`. Comando de publicación: `npx wrangler deploy`.

Variables del Worker, en Settings > Variables and Secrets:

| Nombre | Tipo |
| --- | --- |
| `SUPABASE_URL` | Texto |
| `SUPABASE_PUBLISHABLE_KEY` | Texto |
| `SUPABASE_SECRET_KEY` | **Secreto** |

## Probar en una computadora (opcional)

Con Node 22: `npm install`, copiar `.dev.vars.example` como `.dev.vars`, completarlo y ejecutar `npm run dev`.

## Restaurar una copia de seguridad

En un proyecto nuevo de Supabase, ejecutar 001 y 003. Después, con `psql` y `openssl` instalados:

```sh
export CLAVE='la clave del respaldo'
( echo "set session_replication_role = replica;"
  openssl enc -d -aes-256-cbc -pbkdf2 -pass env:CLAVE -in asistencia.sql.gz.enc | gunzip
) | psql "CADENA_DE_CONEXION" -v ON_ERROR_STOP=1
```
