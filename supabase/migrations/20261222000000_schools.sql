-- One row per record (item, day of sales, event, order, settings), always tied to a school.
create schema if not exists private;

create table public.schools (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  created_at timestamptz not null default now()
);
create table public.members (
  school_id uuid not null references public.schools on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  role text not null default 'staff' check (role in ('manager','staff')),
  name text not null check (char_length(name) between 1 and 60),
  joined_at timestamptz not null default now(),
  primary key (school_id, user_id)
);
create index members_user on public.members (user_id);
create table public.join_codes (
  school_id uuid primary key references public.schools on delete cascade,
  code text not null unique
);
create table public.docs (
  school_id uuid not null references public.schools on delete cascade,
  col text not null check (col in ('config','items','ledger','events','orders')),
  id text not null check (char_length(id) between 1 and 120),
  body jsonb check (body is null or (jsonb_typeof(body) = 'object' and pg_column_size(body) < 262144)), -- null = removed
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (school_id, col, id)
);
create index docs_changed on public.docs (school_id, updated_at);

-- Codes that allow a new school to be opened. Never readable from the app.
create table private.setup_codes (code text primary key);

create function private.role_in(s uuid) returns text language sql stable security definer set search_path = '' as
$$ select role from public.members where school_id = s and user_id = (select auth.uid()) $$;
grant usage on schema private to authenticated;
revoke all on function private.role_in(uuid) from public;
grant execute on function private.role_in(uuid) to authenticated;

create function private.new_code() returns text language sql volatile set search_path = '' as
$$ select string_agg(substr('ABCDEFGHJKMNPQRSTUVWXYZ23456789', 1 + get_byte(b, n) % 31, 1), '' order by n)
   from (select extensions.gen_random_bytes(10) as b) r, generate_series(0, 9) n $$;
revoke all on function private.new_code() from public;

create function private.stamp() returns trigger language plpgsql set search_path = '' as
$$ begin new.updated_at := clock_timestamp(); new.updated_by := auth.uid(); return new; end $$;
create trigger docs_stamp before insert or update on public.docs for each row execute function private.stamp();

alter table public.schools enable row level security;
alter table public.members enable row level security;
alter table public.join_codes enable row level security;
alter table public.docs enable row level security;
alter table private.setup_codes enable row level security;
revoke all on public.schools, public.members, public.join_codes, public.docs from anon, authenticated;
grant select on public.schools, public.members, public.join_codes to authenticated;
grant select, insert, update on public.docs to authenticated;

create policy "members see their school" on public.schools for select to authenticated using (private.role_in(id) is not null);
create policy "members see each other" on public.members for select to authenticated using (private.role_in(school_id) is not null);
create policy "managers see the join code" on public.join_codes for select to authenticated using (private.role_in(school_id) = 'manager');
create policy "members read" on public.docs for select to authenticated using (private.role_in(school_id) is not null);
-- Items, prices and settings are for managers; sales, counts, events and orders are for everyone in the school.
create policy "members add" on public.docs for insert to authenticated
  with check (private.role_in(school_id) = 'manager' or (private.role_in(school_id) = 'staff' and col in ('ledger','events','orders')));
create policy "members change" on public.docs for update to authenticated
  using (private.role_in(school_id) = 'manager' or (private.role_in(school_id) = 'staff' and col in ('ledger','events','orders')))
  with check (private.role_in(school_id) = 'manager' or (private.role_in(school_id) = 'staff' and col in ('ledger','events','orders')));

create function public.create_school(setup_code text, school_name text, my_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from private.setup_codes where code = upper(trim(setup_code))) then raise exception 'That setup code is not valid'; end if;
  insert into public.schools (name) values (trim(school_name)) returning id into s;
  insert into public.members (school_id, user_id, role, name) values (s, auth.uid(), 'manager', trim(my_name));
  insert into public.join_codes values (s, private.new_code());
  return s;
end $$;

create function public.join_school(join_code text, my_name text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  select school_id into s from public.join_codes where code = upper(trim(join_code));
  if s is null then raise exception 'That school code is not valid'; end if;
  insert into public.members (school_id, user_id, role, name) values (s, auth.uid(), 'staff', trim(my_name)) on conflict do nothing;
  return s;
end $$;

create function public.new_join_code(school uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare c text := private.new_code();
begin
  if private.role_in(school) is distinct from 'manager' then raise exception 'Only a manager can do that'; end if;
  update public.join_codes set code = c where school_id = school;
  return c;
end $$;

-- new_role null removes the person. Nobody can change themselves, so a school always keeps a manager.
create function public.set_member(school uuid, person uuid, new_role text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if private.role_in(school) is distinct from 'manager' then raise exception 'Only a manager can do that'; end if;
  if person = auth.uid() then raise exception 'Ask another manager to change your own access'; end if;
  if new_role is null then delete from public.members where school_id = school and user_id = person;
  else update public.members set role = new_role where school_id = school and user_id = person; end if;
end $$;

-- Used by the signup function only (service role)
create function public.code_ok(kind text, code text) returns boolean
language sql stable security definer set search_path = '' as $$
  select case kind when 'join' then exists (select 1 from public.join_codes j where j.code = upper(trim(code_ok.code)))
                   when 'create' then exists (select 1 from private.setup_codes c where c.code = upper(trim(code_ok.code))) else false end $$;

revoke all on function public.create_school(text,text,text), public.join_school(text,text), public.new_join_code(uuid), public.set_member(uuid,uuid,text), public.code_ok(text,text) from public, anon, authenticated;
grant execute on function public.create_school(text,text,text), public.join_school(text,text), public.new_join_code(uuid), public.set_member(uuid,uuid,text) to authenticated;
grant execute on function public.code_ok(text,text) to service_role;

alter publication supabase_realtime add table public.docs;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('photos', 'photos', true, 1048576, array['image/jpeg']);
create policy "managers add photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and exists (select 1 from public.members m where m.user_id = (select auth.uid()) and m.role = 'manager' and m.school_id::text = (storage.foldername(objects.name))[1]));
