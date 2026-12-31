-- Parent accounts: profiles, campers, enrollments, camp forms.
--
-- Run in the Supabase SQL editor (or `supabase db push`). Safe to run twice.
--
-- Who can do what (enforced here, whatever the app does):
--   profiles      parent: read own row, edit own name/phone.   admin: read all
--   campers       parent: read own.                            admin: read all
--   enrollments   parent: read own.                            admin: read all
--   camper_forms  parent: read / insert / update own.          admin: read all
--   anon          nothing.
--   form_deliveries, form_reminders, guest_registrations   server only.
--
-- campers and enrollments have no parent INSERT/UPDATE on purpose: they are
-- written by the server from Stripe and the tracker sheet. A parent who could
-- update their own enrollment could set their own balance to $0.

begin;

create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

-- ---------------------------------------------------------------- tables

create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  email      text not null,
  full_name  text check (char_length(full_name) <= 120),
  phone      text check (char_length(phone) <= 40),
  is_admin   boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.campers (
  id         uuid primary key default gen_random_uuid(),
  parent_id  uuid not null references public.profiles (id) on delete cascade,
  full_name  text not null,
  -- Normalised name; matches a child across Stripe and the tracker sheet.
  name_key   text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (parent_id, name_key),
  unique (id, parent_id)
);

create table if not exists public.enrollments (
  id                uuid primary key default gen_random_uuid(),
  camper_id         uuid not null,
  parent_id         uuid not null references public.profiles (id) on delete cascade,
  week_id           text not null,
  season            integer not null,
  week_label        text not null,
  location_name     text not null,
  full_price_cents  integer not null check (full_price_cents >= 0),
  paid_cents        integer not null default 0 check (paid_cents >= 0),
  balance_due_cents integer not null default 0 check (balance_due_cents >= 0),
  status            text not null check (status in ('deposit_paid', 'paid_in_full', 'cancelled')),
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (camper_id, week_id),
  -- The camper must belong to the same parent as the row that points at it.
  foreign key (camper_id, parent_id) references public.campers (id, parent_id) on delete cascade
);
create index if not exists enrollments_parent_idx on public.enrollments (parent_id);
create index if not exists enrollments_season_idx on public.enrollments (season, week_id);

-- One row per camper per summer. Each section is null until it is completed.
create table if not exists public.camper_forms (
  id            uuid primary key default gen_random_uuid(),
  camper_id     uuid not null,
  parent_id     uuid not null references public.profiles (id) on delete cascade,
  season        integer not null check (season between 2020 and 2100),
  medical       jsonb check (jsonb_typeof(medical) = 'object' and pg_column_size(medical) < 16384),
  emergency     jsonb check (jsonb_typeof(emergency) = 'object' and pg_column_size(emergency) < 16384),
  shirt         jsonb check (jsonb_typeof(shirt) = 'object' and pg_column_size(shirt) < 1024),
  waiver        jsonb check (jsonb_typeof(waiver) = 'object' and pg_column_size(waiver) < 1024),
  media         jsonb check (jsonb_typeof(media) = 'object' and pg_column_size(media) < 4096),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (camper_id, season),
  foreign key (camper_id, parent_id) references public.campers (id, parent_id) on delete cascade
);
create index if not exists camper_forms_parent_idx on public.camper_forms (parent_id);

-- Has each finished checklist reached the Google Form yet? null = still to send.
create table if not exists public.form_deliveries (
  camper_id  uuid not null references public.campers (id) on delete cascade,
  season     integer not null,
  sent_at    timestamptz,
  primary key (camper_id, season)
);

-- When each family was last emailed about unfinished forms.
create table if not exists public.form_reminders (
  parent_id    uuid primary key references public.profiles (id) on delete cascade,
  last_sent_at timestamptz
);

-- Guest checkouts with no account yet, so they can be reminded too. The row is
-- removed once that email has an account.
create table if not exists public.guest_registrations (
  email         text primary key check (email = lower(email)),
  registered_at timestamptz not null default now(),
  last_sent_at  timestamptz
);

-- ------------------------------------------------------------- functions

-- security definer so it can read profiles without tripping profiles' own RLS.
create or replace function private.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select p.is_admin from public.profiles p where p.id = (select auth.uid())), false);
$$;
revoke all on function private.is_admin() from public, anon;
grant execute on function private.is_admin() to authenticated;

create or replace function private.touch_updated_at()
returns trigger language plpgsql set search_path = ''
as $$ begin new.updated_at = now(); return new; end $$;

-- Every auth.users row gets exactly one profile. Google and password sign-ins
-- that share a verified email are one auth.users row, so also one profile.
create or replace function private.sync_profile()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    lower(new.email),
    left(nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')), ''), 120)
  )
  on conflict (id) do update set email = excluded.email;
  return new;
end $$;

drop trigger if exists on_auth_user_change on auth.users;
create trigger on_auth_user_change
  after insert or update of email on auth.users
  for each row when (new.email is not null)
  execute function private.sync_profile();

-- Accounts that existed before this migration.
insert into public.profiles (id, email)
select id, lower(email) from auth.users where email is not null
on conflict (id) do nothing;

do $$
declare t text;
begin
  foreach t in array array['profiles', 'campers', 'enrollments', 'camper_forms'] loop
    execute format('drop trigger if exists touch_updated_at on public.%I', t);
    execute format('create trigger touch_updated_at before update on public.%I for each row execute function private.touch_updated_at()', t);
  end loop;
end $$;

-- ---------------------------------------------------- privileges and RLS

alter table public.profiles     enable row level security;
alter table public.campers      enable row level security;
alter table public.enrollments  enable row level security;
alter table public.camper_forms enable row level security;
-- No policies on these three: only the server can touch them.
alter table public.form_deliveries enable row level security;
alter table public.form_reminders  enable row level security;
alter table public.guest_registrations enable row level security;

revoke all on public.profiles, public.campers, public.enrollments, public.camper_forms, public.form_deliveries, public.form_reminders, public.guest_registrations from anon, authenticated;
grant all on public.profiles, public.campers, public.enrollments, public.camper_forms, public.form_deliveries, public.form_reminders, public.guest_registrations to service_role;

-- is_admin and email are not in the update list, so nobody can promote themselves.
grant select on public.profiles to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;
grant select on public.campers, public.enrollments to authenticated;
grant select, insert, update on public.camper_forms to authenticated;

drop policy if exists "profiles: read own or admin" on public.profiles;
create policy "profiles: read own or admin" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select private.is_admin()));

drop policy if exists "profiles: update own" on public.profiles;
create policy "profiles: update own" on public.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

drop policy if exists "campers: read own or admin" on public.campers;
create policy "campers: read own or admin" on public.campers
  for select to authenticated
  using (parent_id = (select auth.uid()) or (select private.is_admin()));

drop policy if exists "enrollments: read own or admin" on public.enrollments;
create policy "enrollments: read own or admin" on public.enrollments
  for select to authenticated
  using (parent_id = (select auth.uid()) or (select private.is_admin()));

drop policy if exists "camper_forms: read own or admin" on public.camper_forms;
create policy "camper_forms: read own or admin" on public.camper_forms
  for select to authenticated
  using (parent_id = (select auth.uid()) or (select private.is_admin()));

drop policy if exists "camper_forms: insert own" on public.camper_forms;
create policy "camper_forms: insert own" on public.camper_forms
  for insert to authenticated
  with check (parent_id = (select auth.uid()));

drop policy if exists "camper_forms: update own" on public.camper_forms;
create policy "camper_forms: update own" on public.camper_forms
  for update to authenticated
  using (parent_id = (select auth.uid()))
  with check (parent_id = (select auth.uid()));

commit;

-- To make someone a camp director, after they have created their account:
--   update public.profiles set is_admin = true where email = 'director@example.com';
