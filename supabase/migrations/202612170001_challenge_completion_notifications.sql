alter table public.notification_preferences
  add column if not exists challenge_completions boolean not null default true;

alter table public.challenge_members
  add column if not exists completed_at timestamptz;
