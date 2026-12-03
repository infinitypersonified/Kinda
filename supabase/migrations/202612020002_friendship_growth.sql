-- Shared growth features. All state transitions are performed by the API so
-- friendship, participant, timezone, and milestone rules stay authoritative.

create table if not exists public.friendship_streaks (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users(id) on delete cascade,
  purpose text not null default 'General accountability' check (char_length(purpose) between 1 and 120),
  activity text not null default 'Daily check-in' check (char_length(activity) between 1 and 160),
  status text not null default 'pending' check (status in ('pending','active','paused','ended')),
  starts_on date not null default current_date,
  timezone text not null default 'UTC',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  paused_at timestamptz,
  ended_at timestamptz
);

create table if not exists public.friendship_streak_members (
  streak_id uuid not null references public.friendship_streaks(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'invited' check (status in ('invited','accepted','declined')),
  joined_at timestamptz,
  primary key (streak_id, user_id)
);

create table if not exists public.friendship_streak_checkins (
  id uuid primary key default gen_random_uuid(),
  streak_id uuid not null references public.friendship_streaks(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  local_day date not null,
  checked_in_at timestamptz not null default now(),
  timezone text not null default 'UTC',
  note text not null default '' check (char_length(note) <= 240),
  unique (streak_id, user_id, local_day)
);

create table if not exists public.shared_goals (
  id uuid primary key default gen_random_uuid(),
  created_by uuid not null references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 160),
  description text not null default '' check (char_length(description) <= 1000),
  target_value numeric not null check (target_value > 0),
  current_value numeric not null default 0 check (current_value >= 0),
  unit text not null default 'check-ins' check (char_length(unit) between 1 and 40),
  starts_on date not null default current_date,
  due_on date,
  status text not null default 'active' check (status in ('active','completed','paused','ended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (due_on is null or due_on >= starts_on),
  check (current_value <= target_value or status = 'completed')
);

create table if not exists public.shared_goal_members (
  goal_id uuid not null references public.shared_goals(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  contribution numeric not null default 0 check (contribution >= 0),
  joined_at timestamptz not null default now(),
  primary key (goal_id, user_id)
);

create table if not exists public.friendship_milestones (
  id uuid primary key default gen_random_uuid(),
  user_one uuid not null references auth.users(id) on delete cascade,
  user_two uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('became_friends','first_shared_goal','streak_7','streak_30','shared_checkins_10','shared_checkins_100')),
  subject_id uuid,
  achieved_at timestamptz not null default now(),
  check (user_one <> user_two),
  check (user_one < user_two),
  unique (user_one, user_two, kind, subject_id)
);

create table if not exists public.encouragements (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('keep_going','proud_of_you','youve_got_this','rooting_for_you','appreciation')),
  message text not null default '' check (char_length(message) <= 240),
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id)
);

create index if not exists friendship_streak_members_user_idx
  on public.friendship_streak_members (user_id, status);
create index if not exists friendship_streak_checkins_day_idx
  on public.friendship_streak_checkins (streak_id, local_day desc);
create index if not exists shared_goal_members_user_idx
  on public.shared_goal_members (user_id, joined_at desc);
create index if not exists friendship_milestones_pair_idx
  on public.friendship_milestones (user_one, user_two, achieved_at desc);
create index if not exists encouragements_recipient_idx
  on public.encouragements (recipient_id, created_at desc);

alter table public.friendship_streaks enable row level security;
alter table public.friendship_streak_members enable row level security;
alter table public.friendship_streak_checkins enable row level security;
alter table public.shared_goals enable row level security;
alter table public.shared_goal_members enable row level security;
alter table public.friendship_milestones enable row level security;
alter table public.encouragements enable row level security;

grant select on public.friendship_streaks, public.friendship_streak_members,
  public.friendship_streak_checkins, public.shared_goals, public.shared_goal_members,
  public.friendship_milestones, public.encouragements to authenticated;

create or replace function private.is_friendship_streak_member(target_streak uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.friendship_streak_members m where m.streak_id = target_streak and m.user_id = (select auth.uid()))
$$;
create or replace function private.is_shared_goal_member(target_goal uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.shared_goal_members m where m.goal_id = target_goal and m.user_id = (select auth.uid()))
$$;
revoke execute on function private.is_friendship_streak_member(uuid), private.is_shared_goal_member(uuid) from public, anon;
grant execute on function private.is_friendship_streak_member(uuid), private.is_shared_goal_member(uuid) to authenticated;

create policy "streaks read members" on public.friendship_streaks for select to authenticated
  using ((select private.is_friendship_streak_member(id)));
create policy "streak members read members" on public.friendship_streak_members for select to authenticated
  using ((select private.is_friendship_streak_member(streak_id)));
create policy "streak checkins read members" on public.friendship_streak_checkins for select to authenticated
  using ((select private.is_friendship_streak_member(friendship_streak_checkins.streak_id)));
create policy "goals read members" on public.shared_goals for select to authenticated
  using ((select private.is_shared_goal_member(id)));
create policy "goal members read members" on public.shared_goal_members for select to authenticated
  using ((select private.is_shared_goal_member(goal_id)));
create policy "milestones read pair" on public.friendship_milestones for select to authenticated
  using (user_one = (select auth.uid()) or user_two = (select auth.uid()));
create policy "encouragements read participants" on public.encouragements for select to authenticated
  using (sender_id = (select auth.uid()) or recipient_id = (select auth.uid()));
