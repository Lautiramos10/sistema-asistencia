-- =====================================================================
-- ETAPA 5: lo que la aplicación necesita además del esquema inicial.
-- Ejecutar una vez, después de 001_esquema_inicial.sql.
-- =====================================================================
begin;

-- Segundo factor: si el administrador lo activó, sus permisos solo valen
-- cuando la sesión pasó por el código de la app de autenticación (aal2).
create or replace function private.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.profiles
                 where id = (select auth.uid()) and role = 'admin')
     and (coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', '') = 'aal2'
          or not exists (select 1 from auth.mfa_factors
                         where user_id = (select auth.uid()) and status = 'verified'))
$$;

-- Lo primero que pide la app: quién soy y a dónde tengo que ir.
create function public.my_context() returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'role', p.role,
    'is_admin', private.is_admin(),
    'must_change_password', p.must_change_password,
    'employee_id', e.id,
    'first_name', e.first_name,
    'employee_active', e.active)
  from public.profiles p
  left join public.employees e on e.profile_id = p.id
  where p.id = (select auth.uid())
$$;

-- Al restablecer una contraseña, la persona debe elegir otra al ingresar.
create function public.require_password_change(p_employee_id uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_admin();
  update public.profiles set must_change_password = true
   where id = (select profile_id from public.employees where id = p_employee_id);
end $$;

-- El legajo es el usuario para ingresar: con la cuenta creada, no cambia.
create function private.lock_employee_code() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if old.profile_id is not null and new.employee_code <> old.employee_code then
    raise exception 'El legajo no se cambia después de crear el acceso' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger employees_lock_code before update of employee_code on public.employees
  for each row execute function private.lock_employee_code();

revoke execute on function public.my_context(), public.require_password_change(uuid),
  private.lock_employee_code() from public, anon, authenticated;
grant execute on function public.my_context(), public.require_password_change(uuid) to authenticated;

-- Avisa a la API de Supabase que hay funciones nuevas.
notify pgrst, 'reload schema';

commit;
