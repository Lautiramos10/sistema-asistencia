-- =====================================================================
-- ETAPA 7: borra cada noche las coordenadas de más de 90 días.
-- Los fichajes no se tocan. Ejecutar una vez, después de 003.
-- =====================================================================
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;

select cron.schedule(
  'borrar-coordenadas-vencidas',
  '0 9 * * *',   -- 09:00 UTC = 2 o 3 de la madrugada en Denver
  $$ select private.purge_old_locations(90) $$
);
