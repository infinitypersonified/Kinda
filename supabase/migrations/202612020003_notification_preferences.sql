create table if not exists public.notification_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  direct_messages boolean not null default true,
  friendship_streaks boolean not null default true,
  shared_goals boolean not null default true,
  encouragements boolean not null default true,
  activity boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.notification_preferences enable row level security;
grant select on public.notification_preferences to authenticated;
create policy "users read own notification preferences" on public.notification_preferences
  for select to authenticated using (user_id = (select auth.uid()));
