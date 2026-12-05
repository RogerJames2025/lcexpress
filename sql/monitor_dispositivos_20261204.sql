begin;
create table public.lc_monitor_dispositivos (
 actor uuid not null references public.perfiles(id),
 dispositivo text not null check(length(dispositivo) between 1 and 100),
 compilacion text not null check(compilacion ~ '^[a-f0-9]{20}$'),
 conectado boolean not null,
 sincronizado boolean not null,
 ventas integer not null check(ventas between 0 and 1000000),
 rutas integer not null check(rutas between 0 and 1000000),
 inventario integer not null check(inventario between 0 and 1000000),
 conflictos integer not null check(conflictos between 0 and 3000000),
 recibido timestamptz not null default now(),
 primary key(actor,dispositivo)
);
alter table public.lc_monitor_dispositivos enable row level security;
revoke all on public.lc_monitor_dispositivos from public,anon,authenticated;
grant select,insert,update on public.lc_monitor_dispositivos to authenticated;
create policy monitor_leer on public.lc_monitor_dispositivos for select to authenticated using (actor=(select auth.uid()) or exists(select 1 from public.perfiles p where p.id=(select auth.uid()) and p.activo and upper(btrim(p.rol))='ADMIN'));
create policy monitor_insertar on public.lc_monitor_dispositivos for insert to authenticated with check(actor=(select auth.uid()) and exists(select 1 from public.perfiles p where p.id=(select auth.uid()) and p.activo));
create policy monitor_actualizar on public.lc_monitor_dispositivos for update to authenticated using(actor=(select auth.uid())) with check(actor=(select auth.uid()) and exists(select 1 from public.perfiles p where p.id=(select auth.uid()) and p.activo));
create function public.lc_monitor_hora() returns trigger language plpgsql set search_path=pg_catalog as $$begin new.recibido=clock_timestamp();return new;end;$$;
create trigger lc_monitor_hora before insert or update on public.lc_monitor_dispositivos for each row execute function public.lc_monitor_hora();
commit;