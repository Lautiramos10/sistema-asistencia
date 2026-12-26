-- =====================================================================
-- SISTEMA DE ASISTENCIA - ETAPA 2: ESQUEMA INICIAL
-- Zona horaria: Denver, Colorado (America/Denver, con horario de verano)
--
-- Cómo usarlo: Supabase > SQL Editor > pegar TODO el archivo > Run.
-- Se ejecuta UNA sola vez, en un proyecto nuevo. Si algo falla, no queda
-- nada a medias: todo va dentro de una transacción (begin ... commit).
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 1. ESQUEMA PRIVADO Y TIPOS
-- "private" guarda funciones internas. Supabase no lo publica en su API.
-- ---------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public;

create type public.user_role     as enum ('admin', 'employee');
create type public.work_modality as enum ('fixed', 'rotating', 'presence');
create type public.punch_type    as enum ('in', 'out');
create type public.note_type     as enum ('comment', 'correction', 'void');

-- Único lugar donde se define la zona horaria del negocio.
create function private.app_tz() returns text
language sql immutable set search_path = ''
as $$ select 'America/Denver'::text $$;

-- Fecha de hoy en Denver (no la del servidor, que trabaja en UTC).
create function private.today() returns date
language sql stable set search_path = ''
as $$ select (now() at time zone private.app_tz())::date $$;

-- ---------------------------------------------------------------------
-- 2. PERSONAS Y LUGARES
-- ---------------------------------------------------------------------
create table public.profiles (
  id                   uuid primary key references auth.users (id) on delete restrict,
  role                 public.user_role not null default 'employee',
  must_change_password boolean not null default true,
  created_at           timestamptz not null default now()
);

create table public.employees (
  id            uuid primary key default gen_random_uuid(),
  profile_id    uuid unique references public.profiles (id) on delete restrict,
  employee_code text not null unique check (employee_code ~ '^[0-9A-Za-z-]{1,20}$'),
  first_name    text not null check (btrim(first_name) <> ''),
  last_name     text not null check (btrim(last_name) <> ''),
  phone         text,
  job_title     text,
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

create table public.properties (
  id             uuid primary key default gen_random_uuid(),
  name           text not null unique check (btrim(name) <> ''),
  address        text not null,
  latitude       double precision not null check (latitude  between -90  and 90),
  longitude      double precision not null check (longitude between -180 and 180),
  radius_m       integer not null default 100 check (radius_m between 20 and 1000),
  max_accuracy_m integer not null default 100 check (max_accuracy_m between 10 and 500),
  active         boolean not null default true,
  created_at     timestamptz not null default now()
);

-- En qué propiedades puede fichar cada empleado.
create table public.employee_properties (
  employee_id uuid not null references public.employees (id)  on delete restrict,
  property_id uuid not null references public.properties (id) on delete restrict,
  created_at  timestamptz not null default now(),
  primary key (employee_id, property_id)
);
create index employee_properties_property_idx on public.employee_properties (property_id);

create table public.property_qr_codes (
  id          uuid primary key default gen_random_uuid(),
  property_id uuid not null references public.properties (id) on delete restrict,
  token       text not null unique default replace(gen_random_uuid()::text, '-', ''),
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz
);
-- Una propiedad tiene, como máximo, un QR vigente.
create unique index property_qr_codes_one_active
  on public.property_qr_codes (property_id) where revoked_at is null;

-- ---------------------------------------------------------------------
-- 3. PLANIFICACIÓN
-- ---------------------------------------------------------------------
-- Cada cambio del horario habitual es una versión nueva. Para una fecha
-- rige la última versión cuyo valid_from sea anterior o igual a esa fecha.
create table public.schedule_versions (
  id                uuid primary key default gen_random_uuid(),
  employee_id       uuid not null references public.employees (id) on delete restrict,
  valid_from        date not null,
  modality          public.work_modality not null,
  tolerance_minutes integer not null default 10 check (tolerance_minutes between 0 and 120),
  created_at        timestamptz not null default now(),
  unique (employee_id, valid_from)
);

create table public.weekly_shifts (
  id            uuid primary key default gen_random_uuid(),
  version_id    uuid not null references public.schedule_versions (id) on delete cascade,
  weekday       smallint not null check (weekday between 1 and 7),  -- 1 = lunes, 7 = domingo
  property_id   uuid not null references public.properties (id) on delete restrict,
  start_time    time,                                               -- opcional
  end_time      time,                                               -- opcional
  ends_next_day boolean not null default false,
  constraint weekly_shifts_hours check (
    case when ends_next_day
         then end_time is not null and (start_time is null or end_time <= start_time)
         else start_time is null or end_time is null or end_time > start_time end)
);
create index weekly_shifts_version_idx  on public.weekly_shifts (version_id);
create index weekly_shifts_property_idx on public.weekly_shifts (property_id);

-- Una excepción reemplaza TODOS los turnos de esa fecha. Sin turnos = día libre.
create table public.schedule_exceptions (
  id             uuid primary key default gen_random_uuid(),
  employee_id    uuid not null references public.employees (id) on delete restrict,
  exception_date date not null,
  reason         text not null check (btrim(reason) <> ''),
  created_at     timestamptz not null default now(),
  unique (employee_id, exception_date)
);

create table public.exception_shifts (
  id            uuid primary key default gen_random_uuid(),
  exception_id  uuid not null references public.schedule_exceptions (id) on delete cascade,
  property_id   uuid not null references public.properties (id) on delete restrict,
  start_time    time,
  end_time      time,
  ends_next_day boolean not null default false,
  constraint exception_shifts_hours check (
    case when ends_next_day
         then end_time is not null and (start_time is null or end_time <= start_time)
         else start_time is null or end_time is null or end_time > start_time end)
);
create index exception_shifts_exception_idx on public.exception_shifts (exception_id);
create index exception_shifts_property_idx  on public.exception_shifts (property_id);

-- ---------------------------------------------------------------------
-- 4. FICHAJES REALES
-- ---------------------------------------------------------------------
create table public.devices (
  id            uuid primary key default gen_random_uuid(),
  employee_id   uuid not null references public.employees (id) on delete restrict,
  device_key    uuid not null,       -- identificador que genera la app en cada celular
  user_agent    text,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  unique (employee_id, device_key)
);
create index devices_key_idx on public.devices (device_key);

create table public.attendance_events (
  id             uuid primary key default gen_random_uuid(),
  employee_id    uuid not null references public.employees (id)  on delete restrict,
  property_id    uuid not null references public.properties (id) on delete restrict,
  punch          public.punch_type not null,
  occurred_at    timestamptz not null default clock_timestamp(),
  entry_event_id uuid,               -- en una salida: la entrada que cierra
  qr_code_id     uuid not null references public.property_qr_codes (id) on delete restrict,
  device_id      uuid references public.devices (id) on delete restrict,
  distance_m     integer not null check (distance_m >= 0),
  accuracy_m     integer not null check (accuracy_m >= 0),
  request_id     uuid not null unique,   -- un reintento no duplica el fichaje
  unique (id, employee_id, property_id),
  unique (entry_event_id),               -- una entrada se cierra una sola vez
  -- La salida pertenece al mismo empleado y propiedad que su entrada.
  foreign key (entry_event_id, employee_id, property_id)
    references public.attendance_events (id, employee_id, property_id) on delete restrict,
  constraint attendance_events_pairing check ((punch = 'out') = (entry_event_id is not null))
);
create index attendance_events_employee_idx on public.attendance_events (employee_id, occurred_at desc);
create index attendance_events_property_idx on public.attendance_events (property_id, occurred_at desc);

-- Coordenadas aparte: se pueden borrar al vencer su plazo sin tocar el fichaje.
create table public.attendance_locations (
  event_id   uuid primary key references public.attendance_events (id) on delete restrict,
  latitude   double precision not null,
  longitude  double precision not null,
  created_at timestamptz not null default now()
);
create index attendance_locations_created_idx on public.attendance_locations (created_at);

-- Aclaraciones y correcciones. Nunca modifican el fichaje original.
create table public.attendance_notes (
  id                 uuid primary key default gen_random_uuid(),
  employee_id        uuid not null references public.employees (id)  on delete restrict,
  property_id        uuid not null references public.properties (id) on delete restrict,
  note_type          public.note_type not null,
  entry_event_id     uuid,           -- jornada que corrige; vacío si no hubo ningún fichaje
  corrected_in       timestamptz,
  corrected_out      timestamptz,
  supersedes_note_id uuid unique references public.attendance_notes (id) on delete restrict,
  reason             text not null check (btrim(reason) <> ''),
  created_by         uuid not null references public.profiles (id) on delete restrict,
  created_at         timestamptz not null default now(),
  foreign key (entry_event_id, employee_id, property_id)
    references public.attendance_events (id, employee_id, property_id) on delete restrict,
  constraint attendance_notes_shape check (
    case note_type
      when 'correction' then corrected_in is not null and corrected_out is not null
                         and corrected_out > corrected_in
                         and corrected_out <= corrected_in + interval '24 hours'
      when 'void'       then supersedes_note_id is not null
                         and corrected_in is null and corrected_out is null
      else corrected_in is null and corrected_out is null and supersedes_note_id is null
    end)
);
create index attendance_notes_entry_idx    on public.attendance_notes (entry_event_id);
create index attendance_notes_employee_idx on public.attendance_notes (employee_id, created_at desc);

-- ---------------------------------------------------------------------
-- 5. CONTROL
-- ---------------------------------------------------------------------
create table public.security_attempts (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  user_id     uuid,
  employee_id uuid references public.employees (id)  on delete restrict,
  property_id uuid references public.properties (id) on delete restrict,
  reason      text not null,
  distance_m  integer,
  accuracy_m  integer,
  device_key  uuid
);
create index security_attempts_created_idx on public.security_attempts (created_at desc);
create index security_attempts_user_idx    on public.security_attempts (user_id, created_at desc);

create table public.audit_log (
  id         bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  actor_id   uuid,                   -- vacío si se hizo desde el panel de Supabase
  table_name text not null,
  action     text not null,
  old_data   jsonb,
  new_data   jsonb
);
create index audit_log_created_idx on public.audit_log (created_at desc);
create index audit_log_table_idx   on public.audit_log (table_name, created_at desc);

-- ---------------------------------------------------------------------
-- 6. FUNCIONES INTERNAS Y TRIGGERS
-- ---------------------------------------------------------------------
create function private.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.profiles
                 where id = (select auth.uid()) and role = 'admin')
$$;

-- Devuelve vacío si el empleado está inactivo: así pierde el acceso en el acto.
create function private.current_employee_id() returns uuid
language sql stable security definer set search_path = ''
as $$
  select id from public.employees
  where profile_id = (select auth.uid()) and active
$$;

create function private.require_admin() returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Solo el administrador puede hacer esto' using errcode = '42501';
  end if;
end $$;

-- Distancia en metros entre dos coordenadas (fórmula de haversine).
create function private.distance_m(lat1 double precision, lng1 double precision,
                                   lat2 double precision, lng2 double precision)
returns double precision
language sql immutable set search_path = ''
as $$
  select 2 * 6371000 * asin(least(1, sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))
$$;

-- Impide modificar o borrar, incluso con la clave de servicio.
create function private.block_change() returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'La tabla % es un registro histórico: no se modifica ni se borra', tg_table_name
    using errcode = '42501';
end $$;

create trigger attendance_events_immutable before update or delete on public.attendance_events
  for each row execute function private.block_change();
create trigger attendance_events_no_truncate before truncate on public.attendance_events
  for each statement execute function private.block_change();
create trigger attendance_notes_immutable before update or delete on public.attendance_notes
  for each row execute function private.block_change();
create trigger attendance_notes_no_truncate before truncate on public.attendance_notes
  for each statement execute function private.block_change();
create trigger audit_log_immutable before update or delete on public.audit_log
  for each row execute function private.block_change();
create trigger audit_log_no_truncate before truncate on public.audit_log
  for each statement execute function private.block_change();

-- Auditoría: guarda el antes y el después. El código del QR no se copia.
create function private.audit_row() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.audit_log (actor_id, table_name, action, old_data, new_data)
  values ((select auth.uid()), tg_table_name, lower(tg_op),
          case when tg_op <> 'INSERT' then to_jsonb(old) - 'token' end,
          case when tg_op <> 'DELETE' then to_jsonb(new) - 'token' end);
  return null;
end $$;

do $$
declare t text;
begin
  foreach t in array array['profiles', 'employees', 'properties', 'employee_properties',
    'property_qr_codes', 'schedule_versions', 'weekly_shifts', 'schedule_exceptions',
    'exception_shifts']
  loop
    execute format('create trigger %I after insert or update or delete on public.%I
                    for each row execute function private.audit_row()', t || '_audit', t);
  end loop;
end $$;

-- Toda cuenta nueva nace como empleado. Nadie puede registrarse como administrador.
create function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id) values (new.id);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- Al desactivar un empleado se cierra su planificación desde mañana. Así no
-- acumula ausencias y el horario anterior queda intacto.
create function private.close_schedule() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_modality public.work_modality;
begin
  select modality into v_modality from public.schedule_versions
   where employee_id = new.id and valid_from <= private.today()
   order by valid_from desc limit 1;
  delete from public.schedule_versions
   where employee_id = new.id and valid_from > private.today();
  delete from public.schedule_exceptions
   where employee_id = new.id and exception_date > private.today();
  if v_modality is not null then
    insert into public.schedule_versions (employee_id, valid_from, modality)
    values (new.id, private.today() + 1, v_modality);
  end if;
  return null;
end $$;
create trigger employees_close_schedule after update of active on public.employees
  for each row when (old.active and not new.active) execute function private.close_schedule();

-- Rechaza turnos superpuestos. Solo compara los que tienen ambas horas.
create function private.check_overlaps(p_shifts jsonb, p_weekly boolean) returns void
language plpgsql immutable set search_path = ''
as $$
begin
  if exists (
    with s as (
      select n,
             d * 1440 + extract(epoch from st) / 60 as a,
             (d + case when nx then 1 else 0 end) * 1440 + extract(epoch from en) / 60 as b
      from (select ord as n,
                   case when p_weekly then (x ->> 'weekday')::int else 0 end as d,
                   (x ->> 'start_time')::time as st,
                   (x ->> 'end_time')::time as en,
                   coalesce((x ->> 'ends_next_day')::boolean, false) as nx
            from jsonb_array_elements(p_shifts) with ordinality as e (x, ord)) q
      where st is not null and en is not null)
    select 1 from s s1 join s s2 on s1.n <> s2.n
    where (s1.a < s2.b and s2.a < s1.b)
       -- el turno nocturno del domingo contra el del lunes
       or (p_weekly and s1.a < s2.b + 7 * 1440 and s2.a + 7 * 1440 < s1.b)
  ) then
    raise exception 'Hay turnos superpuestos' using errcode = '22023';
  end if;
end $$;

-- ---------------------------------------------------------------------
-- 7. LA FUNCIÓN DE FICHAJE
-- Es el único camino para crear un fichaje. Se llama dos veces:
--   p_confirm = false : valida y dice qué corresponde (no guarda el fichaje)
--   p_confirm = true  : vuelve a validar todo y guarda
-- Ante un problema devuelve ok = false y un código. No lanza un error,
-- porque eso desharía también el registro del intento rechazado.
-- ---------------------------------------------------------------------
create function private.reject_punch(p_reason text, p_employee uuid, p_property uuid,
                                     p_distance double precision, p_accuracy double precision,
                                     p_device uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_distance integer := round(p_distance)::integer;
  v_accuracy integer := case when p_accuracy >= 0 and p_accuracy < 1000000
                             then round(p_accuracy)::integer end;
begin
  insert into public.security_attempts
    (user_id, employee_id, property_id, reason, distance_m, accuracy_m, device_key)
  values ((select auth.uid()), p_employee, p_property, p_reason, v_distance, v_accuracy, p_device);
  return jsonb_build_object('ok', false, 'code', p_reason,
                            'distance_m', v_distance, 'accuracy_m', v_accuracy);
end $$;

create function public.clock_punch(
  p_qr_token      text,
  p_latitude      double precision,
  p_longitude     double precision,
  p_accuracy_m    double precision,
  p_request_id    uuid,
  p_device_key    uuid,
  p_confirm       boolean default false,
  p_expected_type public.punch_type default null,  -- lo que el empleado vio en pantalla
  p_new_entry     boolean default false            -- "no es una salida, estoy entrando"
) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  c_max_open constant interval := interval '16 hours';
  v_uid      uuid := (select auth.uid());
  v_emp      public.employees%rowtype;
  v_qr       public.property_qr_codes%rowtype;
  v_prop     public.properties%rowtype;
  v_last     public.attendance_events%rowtype;
  v_event    public.attendance_events%rowtype;
  v_now      timestamptz;
  v_distance double precision;
  v_type     public.punch_type;
  v_closed   boolean;
  v_device   uuid;
begin
  if v_uid is null then
    return jsonb_build_object('ok', false, 'code', 'NOT_AUTHENTICATED');
  end if;

  -- Una solicitud por vez para cada persona: dos toques rápidos hacen fila.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));
  v_now := clock_timestamp();

  -- Freno a los intentos repetidos.
  if (select count(*) from public.security_attempts
      where user_id = v_uid and created_at > v_now - interval '10 minutes') >= 30 then
    return jsonb_build_object('ok', false, 'code', 'TOO_MANY_ATTEMPTS');
  end if;

  select * into v_emp from public.employees where profile_id = v_uid;
  if not found then
    return private.reject_punch('NO_EMPLOYEE', null, null, null, null, p_device_key);
  end if;
  if not v_emp.active then
    return private.reject_punch('EMPLOYEE_INACTIVE', v_emp.id, null, null, null, p_device_key);
  end if;
  if p_request_id is null or p_device_key is null then
    return private.reject_punch('INVALID_REQUEST', v_emp.id, null, null, null, p_device_key);
  end if;

  -- Si este pedido ya se guardó (se cortó internet), se responde lo mismo.
  if p_confirm then
    select * into v_event from public.attendance_events
     where request_id = p_request_id and employee_id = v_emp.id;
    if found then
      select * into v_prop from public.properties where id = v_event.property_id;
      return jsonb_build_object('ok', true, 'code', 'SAVED', 'type', v_event.punch,
        'event_id', v_event.id, 'property_name', v_prop.name, 'occurred_at', v_event.occurred_at);
    end if;
  end if;

  select * into v_qr from public.property_qr_codes where token = p_qr_token;
  if not found then
    return private.reject_punch('QR_INVALID', v_emp.id, null, null, null, p_device_key);
  end if;
  if v_qr.revoked_at is not null then
    return private.reject_punch('QR_REVOKED', v_emp.id, v_qr.property_id, null, null, p_device_key);
  end if;

  select * into v_prop from public.properties where id = v_qr.property_id;
  if not v_prop.active then
    return private.reject_punch('PROPERTY_INACTIVE', v_emp.id, v_prop.id, null, null, p_device_key);
  end if;
  if not exists (select 1 from public.employee_properties
                 where employee_id = v_emp.id and property_id = v_prop.id) then
    return private.reject_punch('NOT_AUTHORIZED', v_emp.id, v_prop.id, null, null, p_device_key);
  end if;

  if (p_latitude between -90 and 90 and p_longitude between -180 and 180
      and p_accuracy_m >= 0) is not true then
    return private.reject_punch('INVALID_LOCATION', v_emp.id, v_prop.id, null, null, p_device_key);
  end if;
  v_distance := private.distance_m(p_latitude, p_longitude, v_prop.latitude, v_prop.longitude);
  if p_accuracy_m > v_prop.max_accuracy_m then
    return private.reject_punch('LOW_ACCURACY', v_emp.id, v_prop.id, v_distance, p_accuracy_m, p_device_key);
  end if;
  if v_distance > v_prop.radius_m then
    return private.reject_punch('TOO_FAR', v_emp.id, v_prop.id, v_distance, p_accuracy_m, p_device_key);
  end if;

  -- ¿Corresponde entrada o salida?
  select * into v_last from public.attendance_events
   where employee_id = v_emp.id order by occurred_at desc limit 1;

  if v_last.id is not null and v_last.occurred_at > v_now - interval '1 minute' then
    return private.reject_punch('DUPLICATE', v_emp.id, v_prop.id, v_distance, p_accuracy_m, p_device_key);
  end if;

  -- Si ya corregiste esa jornada con una nota, se considera cerrada.
  v_closed := exists (
    select 1 from public.attendance_notes n
    where n.entry_event_id = v_last.id and n.note_type = 'correction'
      and not exists (select 1 from public.attendance_notes s where s.supersedes_note_id = n.id));

  if v_last.punch = 'in' and v_last.property_id = v_prop.id
     and v_last.occurred_at > v_now - c_max_open and not v_closed
     -- "Estoy entrando" solo vale si la entrada abierta es de otro día.
     and not (p_new_entry and (v_last.occurred_at at time zone private.app_tz())::date
                            < (v_now at time zone private.app_tz())::date)
  then v_type := 'out';
  else v_type := 'in';
  end if;

  if not p_confirm then
    return jsonb_build_object('ok', true, 'code', 'PREVIEW', 'type', v_type,
      'property_name', v_prop.name,
      'open_since', case when v_type = 'out' then v_last.occurred_at end,
      'previous_incomplete', v_type = 'in' and v_last.punch = 'in' and not v_closed);
  end if;

  if p_expected_type is distinct from v_type then
    return private.reject_punch('STATE_CHANGED', v_emp.id, v_prop.id, v_distance, p_accuracy_m, p_device_key);
  end if;

  insert into public.devices (employee_id, device_key, user_agent)
  values (v_emp.id, p_device_key,
          left(nullif(current_setting('request.headers', true), '')::jsonb ->> 'user-agent', 300))
  on conflict (employee_id, device_key)
    do update set last_seen_at = now(), user_agent = excluded.user_agent
  returning id into v_device;

  begin
    insert into public.attendance_events
      (employee_id, property_id, punch, occurred_at, entry_event_id, qr_code_id,
       device_id, distance_m, accuracy_m, request_id)
    values (v_emp.id, v_prop.id, v_type, v_now,
            case when v_type = 'out' then v_last.id end, v_qr.id,
            v_device, round(v_distance), round(p_accuracy_m), p_request_id)
    returning * into v_event;
  exception when unique_violation then
    return private.reject_punch('DUPLICATE', v_emp.id, v_prop.id, v_distance, p_accuracy_m, p_device_key);
  end;

  insert into public.attendance_locations (event_id, latitude, longitude)
  values (v_event.id, p_latitude, p_longitude);

  return jsonb_build_object('ok', true, 'code', 'SAVED', 'type', v_type,
    'event_id', v_event.id, 'property_name', v_prop.name, 'occurred_at', v_event.occurred_at);
end $$;

-- ---------------------------------------------------------------------
-- 8. FUNCIONES DEL ADMINISTRADOR
-- ---------------------------------------------------------------------
-- p_shifts: [{"weekday":1,"property_id":"...","start_time":"08:00","end_time":"17:00"}]
create function public.save_weekly_schedule(
  p_employee_id uuid, p_valid_from date, p_modality public.work_modality,
  p_tolerance_minutes integer, p_shifts jsonb
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  perform private.require_admin();
  if p_valid_from < private.today() then
    raise exception 'El horario habitual no se cambia hacia atrás. Usá una excepción para esa fecha'
      using errcode = '22023';
  end if;
  if not exists (select 1 from public.employees where id = p_employee_id and active) then
    raise exception 'El empleado no existe o está inactivo' using errcode = '22023';
  end if;
  perform private.check_overlaps(p_shifts, true);

  delete from public.schedule_versions where employee_id = p_employee_id and valid_from = p_valid_from;
  insert into public.schedule_versions (employee_id, valid_from, modality, tolerance_minutes)
  values (p_employee_id, p_valid_from, p_modality, p_tolerance_minutes) returning id into v_id;

  insert into public.weekly_shifts (version_id, weekday, property_id, start_time, end_time, ends_next_day)
  select v_id, (x ->> 'weekday')::smallint, (x ->> 'property_id')::uuid,
         (x ->> 'start_time')::time, (x ->> 'end_time')::time,
         coalesce((x ->> 'ends_next_day')::boolean, false)
  from jsonb_array_elements(p_shifts) x;

  -- Planificar a alguien en una propiedad también lo autoriza a fichar ahí.
  insert into public.employee_properties (employee_id, property_id)
  select distinct p_employee_id, (x ->> 'property_id')::uuid
  from jsonb_array_elements(p_shifts) x
  on conflict do nothing;
  return v_id;
end $$;

-- Acepta varios empleados: sirve para cargar un feriado de una sola vez.
create function public.save_schedule_exception(
  p_employee_ids uuid[], p_date date, p_reason text, p_shifts jsonb default '[]'
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare v_emp uuid; v_id uuid; v_count integer := 0;
begin
  perform private.require_admin();
  perform private.check_overlaps(p_shifts, false);
  for v_emp in select distinct unnest(p_employee_ids) loop
    delete from public.schedule_exceptions where employee_id = v_emp and exception_date = p_date;
    insert into public.schedule_exceptions (employee_id, exception_date, reason)
    values (v_emp, p_date, p_reason) returning id into v_id;
    insert into public.exception_shifts (exception_id, property_id, start_time, end_time, ends_next_day)
    select v_id, (x ->> 'property_id')::uuid, (x ->> 'start_time')::time, (x ->> 'end_time')::time,
           coalesce((x ->> 'ends_next_day')::boolean, false)
    from jsonb_array_elements(p_shifts) x;
    insert into public.employee_properties (employee_id, property_id)
    select distinct v_emp, (x ->> 'property_id')::uuid from jsonb_array_elements(p_shifts) x
    on conflict do nothing;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- Quita la excepción: esa fecha vuelve al horario habitual.
create function public.delete_schedule_exception(p_employee_id uuid, p_date date) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_admin();
  delete from public.schedule_exceptions where employee_id = p_employee_id and exception_date = p_date;
end $$;

-- Anula el QR vigente y crea otro. También crea el primero.
create function public.rotate_property_qr(p_property_id uuid) returns text
language plpgsql security definer set search_path = ''
as $$
declare v_token text;
begin
  perform private.require_admin();
  update public.property_qr_codes set revoked_at = now()
   where property_id = p_property_id and revoked_at is null;
  insert into public.property_qr_codes (property_id) values (p_property_id) returning token into v_token;
  return v_token;
end $$;

-- Corrige una jornada, o registra una que nunca se fichó (p_entry_event_id vacío).
-- Si esa jornada ya tenía una corrección, la nueva la reemplaza y ambas se conservan.
create function public.add_attendance_correction(
  p_employee_id uuid, p_property_id uuid, p_corrected_in timestamptz, p_corrected_out timestamptz,
  p_reason text, p_entry_event_id uuid default null, p_replaces_note_id uuid default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_prev uuid := p_replaces_note_id; v_id uuid;
begin
  perform private.require_admin();
  if p_corrected_out > now() then
    raise exception 'No se puede corregir con una hora futura' using errcode = '22023';
  end if;
  if p_entry_event_id is not null then
    select n.id into v_prev from public.attendance_notes n
     where n.entry_event_id = p_entry_event_id and n.note_type = 'correction'
       and not exists (select 1 from public.attendance_notes s where s.supersedes_note_id = n.id);
  elsif v_prev is not null and not exists (
      select 1 from public.attendance_notes where id = v_prev and note_type = 'correction'
        and employee_id = p_employee_id and entry_event_id is null) then
    raise exception 'La corrección a reemplazar no corresponde a ese empleado' using errcode = '22023';
  end if;
  insert into public.attendance_notes (employee_id, property_id, note_type, entry_event_id,
    corrected_in, corrected_out, supersedes_note_id, reason, created_by)
  values (p_employee_id, p_property_id, 'correction', p_entry_event_id,
    p_corrected_in, p_corrected_out, v_prev, p_reason, (select auth.uid()))
  returning id into v_id;
  return v_id;
end $$;

-- Deja sin efecto una corrección equivocada, sin borrarla.
create function public.void_attendance_correction(p_note_id uuid, p_reason text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  perform private.require_admin();
  insert into public.attendance_notes
    (employee_id, property_id, note_type, entry_event_id, supersedes_note_id, reason, created_by)
  select employee_id, property_id, 'void', entry_event_id, id, p_reason, (select auth.uid())
  from public.attendance_notes where id = p_note_id and note_type = 'correction'
  returning id into v_id;
  if v_id is null then
    raise exception 'No existe esa corrección' using errcode = '22023';
  end if;
  return v_id;
end $$;

create function public.add_attendance_comment(p_entry_event_id uuid, p_text text) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  perform private.require_admin();
  insert into public.attendance_notes (employee_id, property_id, note_type, entry_event_id, reason, created_by)
  select employee_id, property_id, 'comment', id, p_text, (select auth.uid())
  from public.attendance_events where id = p_entry_event_id and punch = 'in'
  returning id into v_id;
  if v_id is null then
    raise exception 'No existe esa entrada' using errcode = '22023';
  end if;
  return v_id;
end $$;

-- La app la llama después de que la persona cambia su contraseña inicial.
create function public.mark_password_changed() returns void
language sql security definer set search_path = ''
as $$ update public.profiles set must_change_password = false where id = (select auth.uid()) $$;

-- Borra coordenadas vencidas. Se programa en la Etapa 7.
create function private.purge_old_locations(p_days integer default 90) returns integer
language plpgsql security definer set search_path = ''
as $$
declare v_count integer;
begin
  delete from public.attendance_locations where created_at < now() - make_interval(days => p_days);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- ---------------------------------------------------------------------
-- 9. CONSULTAS CALCULADAS
-- security_invoker: cada persona ve solo lo que RLS le permite.
-- ---------------------------------------------------------------------
-- Una fila por jornada: hora original, hora corregida y minutos.
create view public.work_sessions with (security_invoker = true) as
with active_corrections as (
  select n.* from public.attendance_notes n
  where n.note_type = 'correction'
    and not exists (select 1 from public.attendance_notes s where s.supersedes_note_id = n.id)
), s as (
  select i.employee_id, i.property_id, i.id as entry_event_id, c.id as correction_id,
         i.occurred_at as original_in, o.occurred_at as original_out,
         coalesce(c.corrected_in,  i.occurred_at) as effective_in,
         coalesce(c.corrected_out, o.occurred_at) as effective_out
  from public.attendance_events i
  left join public.attendance_events o on o.entry_event_id = i.id
  left join active_corrections c on c.entry_event_id = i.id
  where i.punch = 'in'
  union all
  select c.employee_id, c.property_id, null, c.id, null, null, c.corrected_in, c.corrected_out
  from active_corrections c where c.entry_event_id is null
)
select s.*,
       (s.effective_in at time zone private.app_tz())::date as work_date,
       case when s.effective_out is not null then 'complete'
            when s.effective_in > now() - interval '16 hours'
             and not exists (select 1 from public.attendance_events l
                             where l.employee_id = s.employee_id and l.occurred_at > s.effective_in)
            then 'open' else 'incomplete' end as status,
       floor(extract(epoch from s.effective_out - s.effective_in) / 60)::integer as worked_minutes
from s;

-- Un celular usado por más de un empleado.
create view public.shared_devices with (security_invoker = true) as
select device_key, count(*)::integer as employee_count,
       array_agg(employee_id order by first_seen_at) as employee_ids,
       max(last_seen_at) as last_seen_at
from public.devices group by device_key having count(*) > 1;

-- Qué turnos estaban previstos entre dos fechas, pasadas o futuras.
create function public.planned_shifts(p_from date, p_to date, p_employee_id uuid default null)
returns table (employee_id uuid, shift_date date, source text, shift_id uuid, property_id uuid,
               start_time time, end_time time, ends_next_day boolean,
               start_at timestamptz, end_at timestamptz,
               tolerance_minutes integer, modality public.work_modality)
language sql stable security invoker set search_path = ''
as $$
  with days as (
    select e.id as employee_id, d::date as shift_date
    from public.employees e
    cross join generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') d
    where p_employee_id is null or e.id = p_employee_id
  ), ctx as (
    select days.*, v.id as version_id, v.modality, coalesce(v.tolerance_minutes, 10) as tolerance_minutes,
           x.id as exception_id
    from days
    left join lateral (select * from public.schedule_versions sv
                       where sv.employee_id = days.employee_id and sv.valid_from <= days.shift_date
                       order by sv.valid_from desc limit 1) v on true
    left join public.schedule_exceptions x
      on x.employee_id = days.employee_id and x.exception_date = days.shift_date
  ), shifts as (
    select c.*, 'weekly' as source, w.id as shift_id, w.property_id, w.start_time, w.end_time, w.ends_next_day
    from ctx c join public.weekly_shifts w
      on w.version_id = c.version_id and w.weekday = extract(isodow from c.shift_date)
    where c.exception_id is null
    union all
    select c.*, 'exception', w.id, w.property_id, w.start_time, w.end_time, w.ends_next_day
    from ctx c join public.exception_shifts w on w.exception_id = c.exception_id
  )
  select s.employee_id, s.shift_date, s.source, s.shift_id, s.property_id,
         s.start_time, s.end_time, s.ends_next_day,
         (s.shift_date + s.start_time) at time zone private.app_tz(),
         (s.shift_date + case when s.ends_next_day then 1 else 0 end + s.end_time) at time zone private.app_tz(),
         s.tolerance_minutes, s.modality
  from shifts s
$$;

-- Compara lo planificado con lo fichado. Los minutos quedan vacíos cuando no
-- hay hora de referencia o cuando la diferencia entra en la tolerancia.
create function public.attendance_report(p_from date, p_to date, p_employee_id uuid default null)
returns table (employee_id uuid, work_date date, property_id uuid, kind text, shift_id uuid,
               start_at timestamptz, end_at timestamptz,
               actual_in timestamptz, actual_out timestamptz, worked_minutes integer,
               late_minutes integer, early_in_minutes integer,
               early_out_minutes integer, late_out_minutes integer,
               absent boolean, incomplete boolean)
language sql stable security invoker set search_path = ''
as $$
  with p as materialized (
    select * from public.planned_shifts(p_from - 1, p_to + 1, p_employee_id)
  ), ws as materialized (
    select row_number() over () as n, w.* from public.work_sessions w
    where w.work_date between p_from - 1 and p_to + 1
      and (p_employee_id is null or w.employee_id = p_employee_id)
  ), matched as (
    -- Cada jornada va al turno más cercano de la misma propiedad.
    select distinct on (ws.n) ws.n, p.shift_id, p.shift_date
    from ws join p on p.employee_id = ws.employee_id and p.property_id = ws.property_id
      and (p.shift_date = ws.work_date
        or (p.ends_next_day and p.shift_date = ws.work_date - 1 and ws.effective_in < p.end_at)
        or (p.shift_date = ws.work_date + 1 and p.start_at - ws.effective_in <= interval '2 hours'))
    order by ws.n, abs(extract(epoch from coalesce(
      ws.effective_in - p.start_at,
      coalesce(ws.effective_out, ws.effective_in) - p.end_at,
      interval '12 hours'))), p.shift_id
  ), agg as (
    select m.shift_id, m.shift_date, min(ws.effective_in) as actual_in, max(ws.effective_out) as actual_out,
           sum(ws.worked_minutes)::integer as worked_minutes,
           bool_or(ws.status = 'incomplete') as incomplete,
           -- la última jornada del turno, ¿tiene salida?
           (array_agg(ws.effective_out is not null order by ws.effective_in desc))[1] as last_closed
    from matched m join ws on ws.n = m.n group by m.shift_id, m.shift_date
  ), planned as (
    select p.*, a.actual_in, a.actual_out, a.worked_minutes, a.incomplete, a.last_closed,
           make_interval(mins => p.tolerance_minutes) as tol
    from p left join agg a on a.shift_id = p.shift_id and a.shift_date = p.shift_date
    where p.shift_date between p_from and p_to
  )
  select q.employee_id, q.shift_date, q.property_id, 'planned', q.shift_id, q.start_at, q.end_at,
         q.actual_in, q.actual_out, q.worked_minutes,
         case when q.actual_in  > q.start_at + q.tol
              then floor(extract(epoch from q.actual_in - q.start_at) / 60)::integer end,
         case when q.actual_in  < q.start_at - q.tol
              then floor(extract(epoch from q.start_at - q.actual_in) / 60)::integer end,
         case when q.last_closed and q.actual_out < q.end_at - q.tol
              then floor(extract(epoch from q.end_at - q.actual_out) / 60)::integer end,
         case when q.last_closed and q.actual_out > q.end_at + q.tol
              then floor(extract(epoch from q.actual_out - q.end_at) / 60)::integer end,
         -- Ausente: turno con alguna hora, ya terminado, sin fichajes propios ni
         -- una jornada en esa propiedad que lo cubra de corrido.
         coalesce(q.start_at, q.end_at) is not null
           and q.actual_in is null
           and now() > coalesce(q.end_at, (q.shift_date + 1)::timestamp at time zone private.app_tz())
           and not exists (select 1 from ws where ws.employee_id = q.employee_id
                 and ws.property_id = q.property_id
                 and ws.effective_in < coalesce(q.end_at, q.start_at)
                 and ws.effective_out > coalesce(q.start_at, q.end_at)),
         coalesce(q.incomplete, false)
  from planned q
  union all
  select ws.employee_id, ws.work_date, ws.property_id,
         case when (select sv.modality from public.schedule_versions sv
                    where sv.employee_id = ws.employee_id and sv.valid_from <= ws.work_date
                    order by sv.valid_from desc limit 1) = 'presence'
              then 'presence' else 'unplanned' end,
         null, null, null, ws.effective_in, ws.effective_out, ws.worked_minutes,
         null, null, null, null, false, ws.status = 'incomplete'
  from ws
  where ws.work_date between p_from and p_to
    and not exists (select 1 from matched m where m.n = ws.n)
$$;

-- ---------------------------------------------------------------------
-- 10. PERMISOS Y ROW LEVEL SECURITY
-- Dos cerrojos: GRANT dice qué operación se puede intentar; RLS dice
-- sobre qué filas. Lo que no está escrito acá queda prohibido.
-- ---------------------------------------------------------------------
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public  from public, anon, authenticated;
revoke execute on all functions in schema private from public, anon, authenticated;

grant usage on schema private to authenticated, service_role;
grant execute on function private.app_tz(), private.today(), private.is_admin(),
  private.current_employee_id() to authenticated, service_role;

grant select on public.profiles, public.employees, public.properties, public.employee_properties,
  public.property_qr_codes, public.schedule_versions, public.weekly_shifts,
  public.schedule_exceptions, public.exception_shifts, public.devices, public.attendance_events,
  public.attendance_locations, public.attendance_notes, public.security_attempts, public.audit_log,
  public.work_sessions, public.shared_devices to authenticated;
grant insert, update on public.employees, public.properties to authenticated;  -- RLS: solo admin
grant insert, delete on public.employee_properties to authenticated;           -- RLS: solo admin

grant execute on function
  public.clock_punch(text, double precision, double precision, double precision, uuid, uuid,
                     boolean, public.punch_type, boolean),
  public.save_weekly_schedule(uuid, date, public.work_modality, integer, jsonb),
  public.save_schedule_exception(uuid[], date, text, jsonb),
  public.delete_schedule_exception(uuid, date),
  public.rotate_property_qr(uuid),
  public.add_attendance_correction(uuid, uuid, timestamptz, timestamptz, text, uuid, uuid),
  public.void_attendance_correction(uuid, text),
  public.add_attendance_comment(uuid, text),
  public.mark_password_changed(),
  public.planned_shifts(date, date, uuid),
  public.attendance_report(date, date, uuid)
to authenticated;

-- El servidor de la app crea cuentas con esta clave. Nunca llega al navegador.
grant select, insert, update on public.profiles, public.employees to service_role;

alter table public.profiles             enable row level security;
alter table public.employees            enable row level security;
alter table public.properties           enable row level security;
alter table public.employee_properties  enable row level security;
alter table public.property_qr_codes    enable row level security;
alter table public.schedule_versions    enable row level security;
alter table public.weekly_shifts        enable row level security;
alter table public.schedule_exceptions  enable row level security;
alter table public.exception_shifts     enable row level security;
alter table public.devices              enable row level security;
alter table public.attendance_events    enable row level security;
alter table public.attendance_locations enable row level security;
alter table public.attendance_notes     enable row level security;
alter table public.security_attempts    enable row level security;
alter table public.audit_log            enable row level security;

-- Lectura: el administrador ve todo; el empleado, solo lo suyo.
-- (select ...) hace que PostgreSQL evalúe la función una vez y no por fila.
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));
create policy employees_select on public.employees for select to authenticated
  using (id = (select private.current_employee_id()) or (select private.is_admin()));
create policy employee_properties_select on public.employee_properties for select to authenticated
  using (employee_id = (select private.current_employee_id()) or (select private.is_admin()));
create policy schedule_versions_select on public.schedule_versions for select to authenticated
  using (employee_id = (select private.current_employee_id()) or (select private.is_admin()));
create policy schedule_exceptions_select on public.schedule_exceptions for select to authenticated
  using (employee_id = (select private.current_employee_id()) or (select private.is_admin()));
create policy attendance_events_select on public.attendance_events for select to authenticated
  using (employee_id = (select private.current_employee_id()) or (select private.is_admin()));
create policy attendance_notes_select on public.attendance_notes for select to authenticated
  using (employee_id = (select private.current_employee_id()) or (select private.is_admin()));

-- Los turnos heredan el permiso de su versión o excepción.
create policy weekly_shifts_select on public.weekly_shifts for select to authenticated
  using (exists (select 1 from public.schedule_versions v where v.id = version_id));
create policy exception_shifts_select on public.exception_shifts for select to authenticated
  using (exists (select 1 from public.schedule_exceptions x where x.id = exception_id));

-- El empleado ve las propiedades donde puede fichar, y las de su historial.
create policy properties_select on public.properties for select to authenticated
  using ((select private.is_admin())
    or exists (select 1 from public.employee_properties ep where ep.property_id = properties.id)
    or exists (select 1 from public.attendance_events ae where ae.property_id = properties.id));

-- Solo administrador.
create policy property_qr_codes_admin on public.property_qr_codes for select to authenticated
  using ((select private.is_admin()));
create policy devices_admin on public.devices for select to authenticated
  using ((select private.is_admin()));
create policy attendance_locations_admin on public.attendance_locations for select to authenticated
  using ((select private.is_admin()));
create policy security_attempts_admin on public.security_attempts for select to authenticated
  using ((select private.is_admin()));
create policy audit_log_admin on public.audit_log for select to authenticated
  using ((select private.is_admin()));

-- Escritura directa: solo administrador y solo en estas tres tablas.
create policy employees_insert on public.employees for insert to authenticated
  with check ((select private.is_admin()));
create policy employees_update on public.employees for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy properties_insert on public.properties for insert to authenticated
  with check ((select private.is_admin()));
create policy properties_update on public.properties for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy employee_properties_insert on public.employee_properties for insert to authenticated
  with check ((select private.is_admin()));
create policy employee_properties_delete on public.employee_properties for delete to authenticated
  using ((select private.is_admin()));

commit;
