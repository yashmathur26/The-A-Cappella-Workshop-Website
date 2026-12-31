-- Admin page: who can use it, website edits, camp settings, and the problem log.
-- Also adds the student questionnaire column if that script hasn't been run.
-- Safe to run twice.
begin;

alter table public.camper_forms
  add column if not exists questionnaire jsonb
  check (jsonb_typeof(questionnaire) = 'object' and pg_column_size(questionnaire) < 1024);

-- Emails that become admins as soon as they have an account.
create table if not exists public.admin_emails (
  email    text primary key check (email = lower(email)),
  added_by text,
  added_at timestamptz not null default now()
);
insert into public.admin_emails (email) values ('theacappellaworkshop@gmail.com') on conflict do nothing;

-- Words, pictures and links changed from the admin page. `original` is what the
-- code shows, so an edit stops applying if that part of the page is rewritten.
create table if not exists public.site_content (
  id         text primary key, -- hash of page + kind + original
  page       text not null check (char_length(page) <= 100),
  kind       text not null check (kind in ('text', 'image', 'link')),
  original   text not null check (char_length(original) <= 6000),
  value      text not null check (char_length(value) <= 6000),
  updated_by text,
  updated_at timestamptz not null default now()
);

-- Weeks and prices, promo codes, staff, gallery, FAQ and form links, one row each.
create table if not exists public.site_settings (
  key        text primary key check (key in ('camps', 'codes', 'forms', 'staff', 'gallery', 'faq')),
  value      jsonb not null check (pg_column_size(value) < 1048576),
  updated_by text,
  updated_at timestamptz not null default now()
);

create table if not exists public.site_problems (
  id          uuid primary key default gen_random_uuid(),
  fingerprint text not null,
  email       text not null default '', -- '' when signed out
  kind        text not null,
  message     text not null,
  detail      text not null default '',
  page        text not null default '',
  browser     text not null default '',
  is_test     boolean not null default false, -- happened on localhost
  times       integer not null default 1,
  fixed       boolean not null default false,
  first_seen  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  unique (fingerprint, email)
);
create index if not exists site_problems_last_seen_idx on public.site_problems (last_seen desc);

-- Only the server touches these, after checking the person is an admin.
alter table public.admin_emails  enable row level security;
alter table public.site_content  enable row level security;
alter table public.site_settings enable row level security;
alter table public.site_problems enable row level security;
revoke all on public.admin_emails, public.site_content, public.site_settings, public.site_problems from anon, authenticated;
grant all on public.admin_emails, public.site_content, public.site_settings, public.site_problems to service_role;

-- Pictures uploaded from the admin page. Anyone can view them; only the server can add them.
insert into storage.buckets (id, name, public) values ('site-images', 'site-images', true) on conflict (id) do nothing;

-- As before, plus: a new account with a listed email starts as an admin. They
-- still have to confirm that email before they can sign in.
create or replace function private.sync_profile()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, is_admin)
  values (
    new.id,
    lower(new.email),
    left(nullif(trim(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', '')), ''), 120),
    exists (select 1 from public.admin_emails a where a.email = lower(new.email))
  )
  on conflict (id) do update set email = excluded.email;
  return new;
end $$;

update public.profiles set is_admin = true
where email in (select email from public.admin_emails) and not is_admin;

commit;
