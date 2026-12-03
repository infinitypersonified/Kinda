-- Keep shared-growth state authoritative and idempotent at the database boundary.

alter table public.friendship_streaks
  add column if not exists current_days integer not null default 0 check (current_days >= 0),
  add column if not exists best_days integer not null default 0 check (best_days >= current_days),
  add column if not exists last_completed_on date;

create or replace function private.award_friendship_milestone(
  first_user uuid,
  second_user uuid,
  milestone_kind text,
  milestone_subject uuid default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  one uuid;
  two uuid;
begin
  if first_user < second_user then
    one := first_user;
    two := second_user;
  else
    one := second_user;
    two := first_user;
  end if;

  insert into public.friendship_milestones (user_one, user_two, kind, subject_id)
  values (one, two, milestone_kind, coalesce(milestone_subject, '00000000-0000-0000-0000-000000000000'::uuid))
  on conflict (user_one, user_two, kind, subject_id) do nothing;
end;
$$;

revoke execute on function private.award_friendship_milestone(uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function private.award_friendship_milestone(uuid, uuid, text, uuid) to service_role;

create or replace function private.record_friendship_checkin(
  target_streak uuid,
  actor uuid,
  note_text text default '',
  actor_timezone text default 'UTC'
)
returns table (
  id uuid,
  streak_id uuid,
  user_id uuid,
  local_day date,
  checked_in_at timestamptz,
  timezone text,
  shared_completed boolean,
  current_days integer,
  best_days integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  streak_row public.friendship_streaks%rowtype;
  canonical_day date;
  participant_count integer;
  completed_count integer;
  pair_one uuid;
  pair_two uuid;
  shared_days integer;
  was_already_complete boolean;
begin
  select * into streak_row
    from public.friendship_streaks
    where id = target_streak
    for update;
  if not found then raise exception 'Friendship streak not found'; end if;
  if streak_row.status <> 'active' then raise exception 'This friendship streak is not active'; end if;

  select count(*) into participant_count
    from public.friendship_streak_members
    where friendship_streak_members.streak_id = target_streak
      and friendship_streak_members.status = 'accepted';
  if participant_count <> 2 then raise exception 'Both friends must accept this streak first'; end if;
  if not exists (
    select 1 from public.friendship_streak_members
    where friendship_streak_members.streak_id = target_streak
      and friendship_streak_members.user_id = actor
      and friendship_streak_members.status = 'accepted'
  ) then raise exception 'You are not an accepted member of this friendship streak'; end if;

  if exists (select 1 from pg_timezone_names where name = streak_row.timezone) then
    canonical_day := (now() at time zone streak_row.timezone)::date;
  else
    canonical_day := (now() at time zone 'UTC')::date;
  end if;

  was_already_complete := exists (
    select 1 from public.friendship_streak_checkins
    where friendship_streak_checkins.streak_id = target_streak
      and friendship_streak_checkins.user_id = actor
      and friendship_streak_checkins.local_day = canonical_day
  );

  insert into public.friendship_streak_checkins (streak_id, user_id, local_day, timezone, note)
  values (target_streak, actor, canonical_day, coalesce(nullif(actor_timezone, ''), 'UTC'), left(coalesce(note_text, ''), 240))
  on conflict (streak_id, user_id, local_day) do update
    set note = excluded.note,
        timezone = excluded.timezone;

  select count(*) into completed_count
    from public.friendship_streak_checkins
    where friendship_streak_checkins.streak_id = target_streak
      and friendship_streak_checkins.local_day = canonical_day;

  if completed_count >= 2 and not was_already_complete then
    if streak_row.last_completed_on = canonical_day - 1 then
      streak_row.current_days := streak_row.current_days + 1;
    elsif streak_row.last_completed_on is distinct from canonical_day then
      streak_row.current_days := 1;
    end if;
    streak_row.best_days := greatest(streak_row.best_days, streak_row.current_days);
    streak_row.last_completed_on := canonical_day;
    update public.friendship_streaks
      set current_days = streak_row.current_days,
          best_days = streak_row.best_days,
          last_completed_on = streak_row.last_completed_on,
          updated_at = now()
      where id = target_streak;

    select user_id into pair_one
      from public.friendship_streak_members
      where friendship_streak_members.streak_id = target_streak
        and friendship_streak_members.status = 'accepted'
      order by user_id limit 1;
    select user_id into pair_two
      from public.friendship_streak_members
      where friendship_streak_members.streak_id = target_streak
        and friendship_streak_members.status = 'accepted'
      order by user_id desc limit 1;
    if streak_row.current_days >= 7 then
      perform private.award_friendship_milestone(pair_one, pair_two, 'streak_7', target_streak);
    end if;
    if streak_row.current_days >= 30 then
      perform private.award_friendship_milestone(pair_one, pair_two, 'streak_30', target_streak);
    end if;
    select count(*) into shared_days
      from public.friendship_streak_checkins a
      join public.friendship_streak_checkins b
        on b.streak_id = a.streak_id and b.local_day = a.local_day and b.user_id <> a.user_id
      where a.streak_id = target_streak and a.user_id = pair_one;
    if shared_days >= 10 then
      perform private.award_friendship_milestone(pair_one, pair_two, 'shared_checkins_10', target_streak);
    end if;
    if shared_days >= 100 then
      perform private.award_friendship_milestone(pair_one, pair_two, 'shared_checkins_100', target_streak);
    end if;
  end if;

  return query
    select c.id, c.streak_id, c.user_id, c.local_day, c.checked_in_at, c.timezone,
      completed_count >= 2, s.current_days, s.best_days
    from public.friendship_streak_checkins c
    join public.friendship_streaks s on s.id = c.streak_id
    where c.streak_id = target_streak and c.user_id = actor and c.local_day = canonical_day;
end;
$$;

revoke execute on function private.record_friendship_checkin(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function private.record_friendship_checkin(uuid, uuid, text, text) to service_role;

create or replace function private.award_friendship_on_link()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.award_friendship_milestone(new.user_id, new.friend_id, 'became_friends', null);
  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'friendships_award_milestone'
      and tgrelid = 'public.friendships'::regclass
      and not tgisinternal
  ) then
    create trigger friendships_award_milestone
    after insert on public.friendships
    for each row execute function private.award_friendship_on_link();
  end if;
end;
$$;

create or replace function private.award_friendship_on_goal_member()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  other_member uuid;
begin
  for other_member in
    select user_id from public.shared_goal_members
    where goal_id = new.goal_id and user_id <> new.user_id
  loop
    perform private.award_friendship_milestone(new.user_id, other_member, 'first_shared_goal', new.goal_id);
  end loop;
  return new;
end;
$$;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'shared_goal_members_award_milestone'
      and tgrelid = 'public.shared_goal_members'::regclass
      and not tgisinternal
  ) then
    create trigger shared_goal_members_award_milestone
    after insert on public.shared_goal_members
    for each row execute function private.award_friendship_on_goal_member();
  end if;
end;
$$;

