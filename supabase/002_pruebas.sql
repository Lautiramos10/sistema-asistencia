-- =====================================================================
-- PRUEBAS DE LA ETAPA 2
-- Pegar todo en Supabase > SQL Editor > Run, después del archivo 001.
-- Termina SIEMPRE con un mensaje en rojo. Es a propósito: ese error
-- deshace los datos de prueba y muestra el resultado.
-- =====================================================================
begin;
create schema pruebas;
create table pruebas.r (n serial, nombre text, ok boolean);
create table pruebas.v (k text primary key, id uuid);
grant usage on schema pruebas to authenticated, anon;
grant all on all tables in schema pruebas to authenticated, anon;
grant all on all sequences in schema pruebas to authenticated, anon;

create function pruebas.t(p_nombre text, p_ok boolean) returns void language sql
as $$ insert into pruebas.r (nombre, ok) values (p_nombre, coalesce(p_ok, false)) $$;
create function pruebas.id(p text) returns uuid language sql stable
as $$ select id from pruebas.v where k = p $$;
-- Actúa como una persona con sesión iniciada; 'dueño' vuelve al rol original.
create function pruebas.como(p text) returns void language plpgsql as $$
begin
  if p = 'dueño' then
    perform set_config('role', 'none', true), set_config('request.jwt.claims', '', true);
  else
    perform set_config('request.jwt.claims',
      jsonb_build_object('sub', pruebas.id(p), 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
  end if;
end $$;
-- Verdadero si la orden falla.
create function pruebas.falla(p_sql text) returns boolean language plpgsql as $$
begin execute p_sql; return false; exception when others then return true; end $$;
create function pruebas.dv(p date, h time) returns timestamptz language sql
as $$ select (p + h) at time zone 'America/Denver' $$;
create function pruebas.fichar(p_qr text, lat float8, lng float8, prec float8, conf boolean,
  tipo public.punch_type, req uuid default gen_random_uuid(), nueva boolean default false,
  cel uuid default '00000000-0000-0000-0000-00000000ce11') returns jsonb language sql
as $$ select public.clock_punch(p_qr, lat, lng, prec, req, cel, conf, tipo, nueva) $$;
create function pruebas.evento(p_emp text, p_prop text, p_tipo public.punch_type, p_at timestamptz,
  p_entrada uuid default null) returns uuid language sql as $$
  insert into public.attendance_events (employee_id, property_id, punch, occurred_at, entry_event_id,
    qr_code_id, distance_m, accuracy_m, request_id)
  select pruebas.id(p_emp), pruebas.id(p_prop), p_tipo, p_at, p_entrada, q.id, 5, 10, gen_random_uuid()
  from public.property_qr_codes q where q.property_id = pruebas.id(p_prop) and q.revoked_at is null
  returning id $$;

insert into pruebas.v select k, gen_random_uuid() from unnest(array['admin','u1','u2','u3']) k;
insert into auth.users (id, email) select id, k || '@prueba.invalid' from pruebas.v;
select pruebas.t('Cuenta nueva nace como empleado', (select role = 'employee' from public.profiles where id = pruebas.id('u1')));
update public.profiles set role = 'admin' where id = pruebas.id('admin');

-- ------------------------------------------------ Alta de datos como administrador
select pruebas.como('admin');
with e as (insert into public.employees (profile_id, employee_code, first_name, last_name)
  values (pruebas.id('u1'), 'T-1', 'Ana', 'Uno'), (pruebas.id('u2'), 'T-2', 'Beto', 'Dos'),
         (pruebas.id('u3'), 'T-3', 'Cora', 'Tres') returning id, employee_code)
insert into pruebas.v select 'e' || right(employee_code, 1), id from e;
with p as (insert into public.properties (name, address, latitude, longitude)
  values ('Prueba A', 'Denver', 39.7392, -104.9903), ('Prueba B', 'Denver', 39.7500, -105.0000)
  returning id, name)
insert into pruebas.v select 'p' || right(name, 1), id from p;
create temp table qr as select public.rotate_property_qr(pruebas.id('pA')) as a, public.rotate_property_qr(pruebas.id('pB')) as b;
grant select, update on qr to authenticated;
insert into public.employee_properties values (pruebas.id('e1'), pruebas.id('pA')), (pruebas.id('e2'), pruebas.id('pA'));

-- ------------------------------------------------ Fichaje
select pruebas.como('u1');
select pruebas.t('QR inventado se rechaza', pruebas.fichar('nada', 39.7392, -104.9903, 10, false, null) ->> 'code' = 'QR_INVALID');
select pruebas.t('Propiedad no autorizada se rechaza', pruebas.fichar((select b from qr), 39.75, -105, 10, false, null) ->> 'code' = 'NOT_AUTHORIZED');
select pruebas.t('Lejos de la propiedad se rechaza', pruebas.fichar((select a from qr), 39.7492, -104.9903, 10, false, null) ->> 'code' = 'TOO_FAR');
select pruebas.t('La distancia es correcta (1112 m)', (pruebas.fichar((select a from qr), 39.7492, -104.9903, 10, false, null) ->> 'distance_m')::int between 1105 and 1119);
select pruebas.t('GPS impreciso se rechaza', pruebas.fichar((select a from qr), 39.7392, -104.9903, 300, false, null) ->> 'code' = 'LOW_ACCURACY');
select pruebas.t('Coordenadas NaN se rechazan', pruebas.fichar((select a from qr), 'NaN', -104.9903, 10, false, null) ->> 'code' = 'INVALID_LOCATION');
select pruebas.t('Precisión infinita se rechaza', pruebas.fichar((select a from qr), 39.7392, -104.9903, 'Infinity', false, null) ->> 'code' = 'LOW_ACCURACY');
select pruebas.t('Sin coordenadas se rechaza', pruebas.fichar((select a from qr), null, null, null, false, null) ->> 'code' = 'INVALID_LOCATION');
select pruebas.t('La consulta previa anuncia entrada', pruebas.fichar((select a from qr), 39.7392, -104.9903, 10, false, null) ->> 'type' = 'in');
select pruebas.t('La consulta previa no guarda nada', (select count(*) = 0 from public.attendance_events));
select pruebas.t('Si la pantalla quedó vieja, no guarda', pruebas.fichar((select a from qr), 39.7392, -104.9903, 10, true, 'out') ->> 'code' = 'STATE_CHANGED');
select pruebas.t('Entrada se guarda', pruebas.fichar((select a from qr), 39.7392, -104.9903, 10, true, 'in', '11111111-1111-1111-1111-111111111111') ->> 'code' = 'SAVED');
select pruebas.t('Reintento con el mismo pedido responde igual', pruebas.fichar((select a from qr), 39.7392, -104.9903, 10, true, 'in', '11111111-1111-1111-1111-111111111111') ->> 'code' = 'SAVED');
select pruebas.t('...y no duplica', (select count(*) = 1 from public.attendance_events));
select pruebas.t('Otro fichaje antes de 1 minuto es duplicado', pruebas.fichar((select a from qr), 39.7392, -104.9903, 10, true, 'out') ->> 'code' = 'DUPLICATE');
select pruebas.t('La jornada figura abierta', (select status = 'open' from public.work_sessions));

-- ------------------------------------------------ Permisos del empleado
select pruebas.t('Empleado ve solo su ficha', (select count(*) = 1 from public.employees));
select pruebas.t('Empleado no ve códigos QR', (select count(*) = 0 from public.property_qr_codes));
select pruebas.t('Empleado no ve coordenadas guardadas', (select count(*) = 0 from public.attendance_locations));
select pruebas.t('Empleado no ve auditoría ni rechazos', (select count(*) from public.audit_log) + (select count(*) from public.security_attempts) = 0);
select pruebas.t('Empleado ve solo su propiedad', (select count(*) = 1 from public.properties));
select pruebas.t('Empleado no puede insertar un fichaje directo', pruebas.falla('insert into public.attendance_events (employee_id) values (null)'));
select pruebas.t('Empleado no puede borrar fichajes', pruebas.falla('delete from public.attendance_events'));
select pruebas.t('Empleado no puede hacerse administrador', pruebas.falla('update public.profiles set role = ''admin'''));
select pruebas.t('Empleado no puede crear propiedades', pruebas.falla($q$insert into public.properties (name, address, latitude, longitude) values ('X','X',0,0)$q$));
with u as (update public.employees set first_name = 'Hack' returning 1) select pruebas.t('Empleado no puede editar su ficha', (select count(*) = 0 from u));
select pruebas.t('Empleado no puede autorizarse solo', pruebas.falla(format('insert into public.employee_properties values (%L, %L)', pruebas.id('e1'), pruebas.id('pB'))));
select pruebas.t('Empleado no puede cambiar horarios', pruebas.falla(format('select public.save_weekly_schedule(%L, current_date + 2, ''fixed'', 10, ''[]'')', pruebas.id('e1'))));
select pruebas.t('Empleado no puede corregir jornadas', pruebas.falla(format('select public.add_attendance_correction(%L, %L, now() - interval ''2 h'', now() - interval ''1 h'', ''x'')', pruebas.id('e1'), pruebas.id('pA'))));
select pruebas.t('Empleado no puede generar QR', pruebas.falla(format('select public.rotate_property_qr(%L)', pruebas.id('pA'))));
select pruebas.t('Empleado no puede usar funciones internas', pruebas.falla('select private.purge_old_locations(0)'));
select pruebas.como('u2');
select pruebas.t('Un empleado no ve fichajes de otro', (select count(*) = 0 from public.attendance_events) and (select count(*) = 0 from public.work_sessions));
select pruebas.t('...ni horarios ni reportes de otro', (select count(*) = 0 from public.attendance_report(current_date - 1, current_date + 1, pruebas.id('e1'))));
select pruebas.fichar((select a from qr), 39.7392, -104.9903, 10, true, 'in');   -- mismo celular que Ana
select pruebas.como('dueño');
set local role anon;
select pruebas.t('Sin sesión no se lee nada', pruebas.falla('select 1 from public.employees'));
select pruebas.t('Sin sesión no se ficha', pruebas.falla('select public.clock_punch(''x'',0,0,0,null,null)'));
reset role;

-- ------------------------------------------------ Administrador
select pruebas.como('admin');
select pruebas.t('Los rechazos quedaron registrados', (select count(*) >= 10 from public.security_attempts));
select pruebas.t('Celular compartido se detecta', (select employee_count = 2 from public.shared_devices));
select pruebas.t('Administrador no puede borrar fichajes', pruebas.falla('delete from public.attendance_events'));
select pruebas.t('Administrador no puede editar fichajes', pruebas.falla('update public.attendance_events set occurred_at = now()'));
select pruebas.t('Administrador no puede tocar la auditoría', pruebas.falla('delete from public.audit_log'));
select pruebas.t('El administrador no ficha', pruebas.fichar((select a from qr), 39.7392, -104.9903, 10, false, null) ->> 'code' = 'NO_EMPLOYEE');
create temp table viejo as select a from qr;
update qr set a = public.rotate_property_qr(pruebas.id('pA'));
select pruebas.t('La auditoría no guarda el código del QR', (select bool_and(not coalesce(new_data, old_data) ? 'token') from public.audit_log where table_name = 'property_qr_codes'));
grant select on viejo to authenticated;
select pruebas.como('u1');
select pruebas.t('El QR anterior deja de servir', pruebas.fichar((select a from viejo), 39.7392, -104.9903, 10, false, null) ->> 'code' = 'QR_REVOKED');
select pruebas.como('dueño');
select pruebas.t('Ni el dueño de la base edita un fichaje', pruebas.falla('update public.attendance_events set distance_m = 0'));
select pruebas.t('Ni vacía la tabla', pruebas.falla('truncate public.attendance_events cascade'));
update public.attendance_locations set created_at = now() - interval '91 days';
select pruebas.t('Las coordenadas vencidas se borran', private.purge_old_locations() = 2);
select pruebas.t('...y los fichajes quedan', (select count(*) = 2 from public.attendance_events));

-- ------------------------------------------------ Secuencias (con Cora, horas pasadas)
insert into public.employee_properties values (pruebas.id('e3'), pruebas.id('pA')), (pruebas.id('e3'), pruebas.id('pB'));
insert into pruebas.v values ('ev1', pruebas.evento('e3', 'pA', 'in', now() - interval '20 h'));
select pruebas.como('u3');
select pruebas.t('Entrada abierta hace 20 h: corresponde entrada nueva', (select x ->> 'type' = 'in' and (x ->> 'previous_incomplete')::boolean from pruebas.fichar((select a from qr), 39.7392, -104.9903, 10, false, null) x));
select pruebas.t('La jornada olvidada figura incompleta', (select status = 'incomplete' from public.work_sessions));
select pruebas.como('dueño');
select pruebas.evento('e3', 'pA', 'in', now() - interval '14 h');
select pruebas.como('u3');
select pruebas.t('Entrada abierta hace 14 h: propone salida', pruebas.fichar((select a from qr), 39.7392, -104.9903, 10, false, null) ->> 'type' = 'out');
select pruebas.t('"Estoy entrando" solo cambia el tipo si es de otro día', pruebas.fichar((select a from qr), 39.7392, -104.9903, 10, false, null, gen_random_uuid(), true) ->> 'type'
  = case when private.today() > ((now() - interval '14 h') at time zone 'America/Denver')::date then 'in' else 'out' end);
select pruebas.como('dueño');
insert into pruebas.v values ('ev2', pruebas.evento('e3', 'pB', 'in', now() - interval '3 h'));
select pruebas.como('u3');
select pruebas.t('Con entrada en B, fichar en A es entrada', pruebas.fichar((select a from qr), 39.7392, -104.9903, 10, false, null) ->> 'type' = 'in');
select pruebas.t('Con entrada en B, fichar en B es salida', pruebas.fichar((select b from qr), 39.75, -105, 10, false, null) ->> 'type' = 'out');
select pruebas.como('admin');
select public.add_attendance_correction(pruebas.id('e3'), pruebas.id('pB'), now() - interval '3 h', now() - interval '1 h', 'Olvidó la salida', pruebas.id('ev2'));
select pruebas.t('La corrección completa las horas', (select status = 'complete' and worked_minutes = 120 and original_out is null from public.work_sessions where entry_event_id = pruebas.id('ev2')));
insert into pruebas.v select 'n2', public.add_attendance_correction(pruebas.id('e3'), pruebas.id('pB'), now() - interval '3 h', now() - interval '2 h', 'Era a otra hora', pruebas.id('ev2'));
select pruebas.t('Una segunda corrección reemplaza a la primera', (select worked_minutes = 60 from public.work_sessions where entry_event_id = pruebas.id('ev2')));
select pruebas.t('...y ambas se conservan', (select count(*) = 2 from public.attendance_notes));
select pruebas.como('u3');
select pruebas.t('Tras la corrección, lo que sigue es entrada', pruebas.fichar((select b from qr), 39.75, -105, 10, false, null) ->> 'type' = 'in');
select pruebas.como('admin');
select public.void_attendance_correction(pruebas.id('n2'), 'Me equivoqué');
select pruebas.t('Anular la corrección vuelve al original', (select worked_minutes is null from public.work_sessions where entry_event_id = pruebas.id('ev2')));
select pruebas.t('No se corrige con hora futura', pruebas.falla(format('select public.add_attendance_correction(%L, %L, now(), now() + interval ''1 h'', ''x'')', pruebas.id('e3'), pruebas.id('pA'))));

-- ------------------------------------------------ Planificación
select pruebas.t('No se cambia el horario habitual hacia atrás', pruebas.falla(format('select public.save_weekly_schedule(%L, current_date - 5, ''fixed'', 10, ''[]'')', pruebas.id('e2'))));
select pruebas.t('Turnos superpuestos se rechazan', pruebas.falla(format('select public.save_weekly_schedule(%L, current_date + 5, ''fixed'', 10, %L)', pruebas.id('e2'),
  format('[{"weekday":1,"property_id":"%1$s","start_time":"08:00","end_time":"12:00"},{"weekday":1,"property_id":"%1$s","start_time":"11:00","end_time":"15:00"}]', pruebas.id('pA')))));
select pruebas.t('Nocturno del domingo contra lunes temprano se rechaza', pruebas.falla(format('select public.save_weekly_schedule(%L, current_date + 5, ''fixed'', 10, %L)', pruebas.id('e2'),
  format('[{"weekday":7,"property_id":"%1$s","start_time":"22:00","end_time":"06:00","ends_next_day":true},{"weekday":1,"property_id":"%1$s","start_time":"05:00","end_time":"09:00"}]', pruebas.id('pA')))));
select public.save_weekly_schedule(pruebas.id('e2'), current_date + 5, 'rotating', 10,
  format('[{"weekday":1,"property_id":"%1$s","start_time":"08:00"},{"weekday":1,"property_id":"%2$s","end_time":"20:00"},{"weekday":2,"property_id":"%2$s"}]', pruebas.id('pA'), pruebas.id('pB'))::jsonb);
select pruebas.t('Turnos parciales y sin hora se aceptan', (select count(*) = 3 from public.weekly_shifts));
select pruebas.t('Planificar en B autoriza a fichar en B', exists (select 1 from public.employee_properties where employee_id = pruebas.id('e2') and property_id = pruebas.id('pB')));

-- Escenario de Beto en fechas pasadas fijas (se carga como dueño).
select pruebas.como('dueño');
insert into public.schedule_versions (id, employee_id, valid_from, modality) values
  ('aaaaaaaa-0000-0000-0000-000000000001', pruebas.id('e2'), '2026-03-01', 'fixed'),
  ('aaaaaaaa-0000-0000-0000-000000000002', pruebas.id('e2'), '2026-04-01', 'fixed');
insert into public.weekly_shifts (version_id, weekday, property_id, start_time, end_time, ends_next_day)
select 'aaaaaaaa-0000-0000-0000-000000000001'::uuid, d, pruebas.id('pA'), time '08:00', time '17:00', false from generate_series(1, 5) d
union all select 'aaaaaaaa-0000-0000-0000-000000000001'::uuid, 6, pruebas.id('pA'), '22:00', '06:00', true
union all select 'aaaaaaaa-0000-0000-0000-000000000002'::uuid, d, pruebas.id('pA'), '10:00', '18:00', false from generate_series(1, 5) d;
select pruebas.t('El horario viejo se consulta tal como era', (select start_time = '08:00' from public.planned_shifts('2026-03-10', '2026-03-10', pruebas.id('e2'))));
select pruebas.t('El nuevo rige desde su fecha', (select start_time = '10:00' from public.planned_shifts('2026-04-01', '2026-04-01', pruebas.id('e2'))));
select pruebas.t('Hora de invierno: 08:00 son las 15:00 UTC', (select start_at = '2026-03-06 15:00+00' from public.planned_shifts('2026-03-06', '2026-03-06', pruebas.id('e2'))));
select pruebas.t('Hora de verano: 08:00 son las 14:00 UTC', (select start_at = '2026-03-09 14:00+00' from public.planned_shifts('2026-03-09', '2026-03-09', pruebas.id('e2'))));
select pruebas.t('Turno nocturno en el cambio de hora dura 7 h reales', (select end_at - start_at = interval '7 h' from public.planned_shifts('2026-03-07', '2026-03-07', pruebas.id('e2'))));

create function pruebas.jornada(d date, a time, d2 date, b time, p text default 'pA') returns uuid language plpgsql as $$
declare e uuid := pruebas.evento('e2', p, 'in', pruebas.dv(d, a));
begin if b is not null then perform pruebas.evento('e2', p, 'out', pruebas.dv(d2, b), e); end if; return e; end $$;
select pruebas.jornada('2026-03-10', '08:25', '2026-03-10', '16:30');                                       -- tarde y sale antes
select pruebas.jornada('2026-03-11', '08:09', '2026-03-11', '12:00'), pruebas.jornada('2026-03-11', '12:45', '2026-03-11', '17:05'); -- con almuerzo
select pruebas.jornada('2026-03-12', '08:00', null, null);                                                  -- olvidó la salida
select pruebas.jornada('2026-03-14', '21:55', '2026-03-15', '06:02');                                       -- nocturno
select pruebas.jornada('2026-03-21', '23:00', '2026-03-22', '00:10'), pruebas.jornada('2026-03-22', '00:40', '2026-03-22', '06:00'); -- nocturno con corte
select pruebas.jornada('2026-03-16', '08:00', '2026-03-16', '17:00', 'pB');                                 -- otra propiedad
insert into public.schedule_exceptions (employee_id, exception_date, reason) values (pruebas.id('e2'), '2026-03-17', 'Feriado');
create temp table rep as select * from public.attendance_report('2026-03-10', '2026-03-22', pruebas.id('e2'));
select pruebas.t('Tardanza de 25 min y salida 30 min antes', (select late_minutes = 25 and early_out_minutes = 30 and not absent from rep where work_date = '2026-03-10'));
select pruebas.t('Dentro de la tolerancia no hay incidencias', (select late_minutes is null and early_out_minutes is null and late_out_minutes is null from rep where work_date = '2026-03-11'));
select pruebas.t('El almuerzo fichado se descuenta (491 min)', (select worked_minutes = 491 from rep where work_date = '2026-03-11'));
select pruebas.t('Sin salida: incompleta, sin ausencia ni salida anticipada', (select incomplete and not absent and early_out_minutes is null from rep where work_date = '2026-03-12'));
select pruebas.t('Sin fichajes: ausencia', (select absent from rep where work_date = '2026-03-13'));
select pruebas.t('Nocturno cuenta en el día que empieza', (select worked_minutes = 487 and late_minutes is null and not absent from rep where work_date = '2026-03-14'));
select pruebas.t('Nocturno con corte tras medianoche es un solo turno', (select count(*) = 1 and max(worked_minutes) = 390 and max(late_minutes) = 60 from rep where work_date in ('2026-03-21', '2026-03-22')));
select pruebas.t('En otra propiedad: ausente allá y no planificado acá', (select count(*) filter (where absent) = 1 and count(*) filter (where kind = 'unplanned') = 1 from rep where work_date = '2026-03-16'));
select pruebas.t('Feriado: sin turnos ni ausencia', (select count(*) = 0 from rep where work_date = '2026-03-17'));

-- Parcialmente definidos y sin horario (Ana).
insert into public.schedule_versions (id, employee_id, valid_from, modality) values
  ('aaaaaaaa-0000-0000-0000-000000000003', pruebas.id('e1'), '2026-03-01', 'fixed'),
  ('aaaaaaaa-0000-0000-0000-000000000004', pruebas.id('e1'), '2026-05-01', 'presence');
insert into public.weekly_shifts (version_id, weekday, property_id, start_time, end_time) values
  ('aaaaaaaa-0000-0000-0000-000000000003', 1, pruebas.id('pA'), '08:00', null),
  ('aaaaaaaa-0000-0000-0000-000000000003', 2, pruebas.id('pA'), null, '17:00'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 3, pruebas.id('pA'), null, null),
  ('aaaaaaaa-0000-0000-0000-000000000003', 4, pruebas.id('pA'), '08:00', '12:00'),
  ('aaaaaaaa-0000-0000-0000-000000000003', 4, pruebas.id('pA'), '14:00', '18:00');
create function pruebas.ana(d date, a time, b time) returns void language plpgsql as $$
declare e uuid := pruebas.evento('e1', 'pA', 'in', pruebas.dv(d, a));
begin perform pruebas.evento('e1', 'pA', 'out', pruebas.dv(d, b), e); end $$;
select pruebas.ana('2026-03-09', '09:00', '10:00'), pruebas.ana('2026-03-10', '15:00', '16:00'),
       pruebas.ana('2026-03-12', '08:00', '18:00'), pruebas.ana('2026-03-19', '08:00', '12:00'),
       pruebas.ana('2026-05-05', '06:00', '23:00');
create temp table ra as select * from public.attendance_report('2026-03-09', '2026-05-06', pruebas.id('e1'));
select pruebas.t('Solo entrada: evalúa tardanza y no salida', (select late_minutes = 60 and early_out_minutes is null from ra where work_date = '2026-03-09'));
select pruebas.t('Solo salida: evalúa salida y no tardanza', (select late_minutes is null and early_out_minutes = 60 from ra where work_date = '2026-03-10'));
select pruebas.t('Sin horas: nunca hay ausencia', (select not absent from ra where work_date = '2026-03-11'));
select pruebas.t('Trabajo de corrido cubre los dos turnos', (select count(*) = 2 and not bool_or(absent) from ra where work_date = '2026-03-12'));
select pruebas.t('Faltar al segundo turno es una ausencia', (select count(*) filter (where absent) = 1 from ra where work_date = '2026-03-19'));
select pruebas.t('Modalidad presencia: horas sin incidencias', (select kind = 'presence' and worked_minutes = 1020 and late_minutes is null and not absent from ra where work_date = '2026-05-05'));

-- ------------------------------------------------ Baja de un empleado
select pruebas.como('admin');
update public.employees set active = false where id = pruebas.id('e2');
select pruebas.t('Al desactivar no quedan turnos futuros', (select count(*) = 0 from public.planned_shifts(private.today() + 1, private.today() + 30, pruebas.id('e2'))));
select pruebas.t('...y los pasados siguen', (select count(*) = 1 from public.planned_shifts('2026-03-10', '2026-03-10', pruebas.id('e2'))));
select pruebas.t('Desactivar quedó en la auditoría', exists (select 1 from public.audit_log where table_name = 'employees' and actor_id = pruebas.id('admin') and old_data ->> 'active' = 'true' and new_data ->> 'active' = 'false'));
select pruebas.como('u2');
select pruebas.t('Empleado inactivo no ficha', pruebas.fichar((select a from qr), 39.7392, -104.9903, 10, false, null) ->> 'code' = 'EMPLOYEE_INACTIVE');
select pruebas.t('Empleado inactivo no ve datos', (select count(*) from public.employees) + (select count(*) from public.attendance_events) = 0);
select pruebas.como('u3');
do $$ begin for i in 1..31 loop perform pruebas.fichar('x', 0, 0, 0, false, null); end loop; end $$;
select pruebas.t('Demasiados intentos se frenan', pruebas.fichar('x', 0, 0, 0, false, null) ->> 'code' = 'TOO_MANY_ATTEMPTS');
select pruebas.como('dueño');
select pruebas.t('Todas las tablas públicas tienen RLS', (select bool_and(relrowsecurity) from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'));

do $$
declare v_ok int; v_total int; v_mal text;
begin
  select count(*) filter (where ok), count(*), string_agg(nombre, ' | ') filter (where not ok)
    into v_ok, v_total, v_mal from pruebas.r;
  raise exception 'RESULTADO: % de % pruebas correctas. %', v_ok, v_total,
    coalesce('FALLARON: ' || v_mal, 'Todo bien. Los datos de prueba se deshicieron.');
end $$;
