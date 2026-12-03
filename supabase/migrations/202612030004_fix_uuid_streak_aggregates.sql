-- Repair UUID pair selection on PostgreSQL versions without min(uuid)/max(uuid) aggregates.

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

create or replace function private.record_task_friendship_streak()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  active_streak record;
  streak_checkin record;
  first_friend uuid;
  second_friend uuid;
  direct_conversation uuid;
  event_created_at timestamptz;
  event_content text;
  event_key_value text;
begin
  if new.type <> 'completed' or new.user_id is null then
    return new;
  end if;

  for active_streak in
    select s.id, s.timezone
    from public.friendship_streaks s
    join public.friendship_streak_members m on m.streak_id = s.id
    where m.user_id = new.user_id
      and m.status = 'accepted'
      and s.status = 'active'
  loop
    select * into streak_checkin
    from private.record_friendship_checkin(
      active_streak.id,
      new.user_id,
      'Completed a task',
      active_streak.timezone
    );

    if coalesce(streak_checkin.shared_completed, false) then
      select user_id into first_friend
      from public.friendship_streak_members
      where streak_id = active_streak.id and status = 'accepted'
      order by user_id limit 1;
      select user_id into second_friend
      from public.friendship_streak_members
      where streak_id = active_streak.id and status = 'accepted'
      order by user_id desc limit 1;

      if first_friend is null or second_friend is null then
        continue;
      end if;

      insert into public.direct_conversations (participant_one, participant_two)
      values (first_friend, second_friend)
      on conflict (participant_one, participant_two)
      do update set updated_at = now()
      returning id into direct_conversation;

      event_key_value := 'friendship-streak:' || active_streak.id::text || ':' || streak_checkin.local_day::text;
      event_content := 'You both kept your ' || streak_checkin.current_days::text || '-day streak!';

      insert into public.direct_messages (
        conversation_id, sender_id, content, message_type, event_key, streak_id
      ) values (
        direct_conversation, new.user_id, event_content, 'streak', event_key_value, active_streak.id
      )
      on conflict (event_key) where event_key is not null do nothing
      returning created_at into event_created_at;

      if event_created_at is not null then
        update public.direct_conversations
        set updated_at = event_created_at, last_message_at = event_created_at
        where id = direct_conversation;
      end if;
    end if;
  end loop;

  return new;
end;
$$;

create or replace function public.reconcile_friendship_streak_today(target_streak uuid)
returns date
language plpgsql
security definer
set search_path = ''
as $$
declare
  streak_row public.friendship_streaks%rowtype;
  streak_member record;
  streak_day date;
  valid_timezone text;
  latest_shared_day date;
  rebuilt_current_days integer;
  first_friend uuid;
  second_friend uuid;
  direct_conversation uuid;
  event_created_at timestamptz;
begin
  select * into streak_row
  from public.friendship_streaks
  where id = target_streak;
  if not found or streak_row.status <> 'active' then
    return null;
  end if;

  valid_timezone := case
    when exists (select 1 from pg_timezone_names where name = streak_row.timezone)
      then streak_row.timezone
    else 'UTC'
  end;
  streak_day := (now() at time zone valid_timezone)::date;

  -- Backfill task completions since the streak began. This repairs check-ins
  -- missed before the task event trigger was installed and counts pre-acceptance
  -- completions from the same streak period once both friends accept.
  insert into public.friendship_streak_checkins
    (streak_id, user_id, local_day, timezone, note)
  select target_streak, completed.user_id, completed.local_day,
    valid_timezone, 'Completed a task'
  from (
    select tasks.user_id,
      (tasks.completed_at at time zone valid_timezone)::date as local_day
    from public.tasks
    join public.friendship_streak_members members
      on members.streak_id = target_streak
      and members.user_id = tasks.user_id
      and members.status = 'accepted'
    where tasks.done = true
      and tasks.completed_at is not null
      and tasks.completed_at >= (streak_row.starts_on::timestamp at time zone valid_timezone)
      and (tasks.completed_at at time zone valid_timezone)::date <= streak_day
    group by tasks.user_id, (tasks.completed_at at time zone valid_timezone)::date
  ) completed
  on conflict (streak_id, user_id, local_day) do nothing;

  -- Rebuild the visible counter from paired check-in days so an older missed
  -- event cannot leave the UI at zero after both friends completed tasks.
  with shared_days as (
    select a.local_day
    from public.friendship_streak_checkins a
    join public.friendship_streak_checkins b
      on b.streak_id = a.streak_id
      and b.local_day = a.local_day
      and b.user_id <> a.user_id
    where a.streak_id = target_streak
      and a.user_id = (
        select user_id from public.friendship_streak_members
        where streak_id = target_streak and status = 'accepted'
        order by user_id limit 1
      )
  ), latest as (
    select max(local_day) as latest_day from shared_days
  ), grouped as (
    select shared_days.local_day,
      shared_days.local_day - row_number() over (order by shared_days.local_day)::integer as day_group
    from shared_days
  )
  select latest.latest_day,
    case
      when latest.latest_day >= streak_day - 1 then (
        select count(*)::integer from grouped
        where day_group = (select day_group from grouped order by local_day desc limit 1)
      )
      else 0
    end
  into latest_shared_day, rebuilt_current_days
  from latest;

  if latest_shared_day is not null then
    update public.friendship_streaks
    set current_days = rebuilt_current_days,
        best_days = greatest(best_days, rebuilt_current_days),
        last_completed_on = latest_shared_day,
        updated_at = now()
    where id = target_streak
      and (current_days is distinct from rebuilt_current_days
        or last_completed_on is distinct from latest_shared_day);

    if latest_shared_day = streak_day then
      select user_id into first_friend
      from public.friendship_streak_members
      where streak_id = target_streak and status = 'accepted'
      order by user_id limit 1;
      select user_id into second_friend
      from public.friendship_streak_members
      where streak_id = target_streak and status = 'accepted'
      order by user_id desc limit 1;

      insert into public.direct_conversations (participant_one, participant_two)
      values (first_friend, second_friend)
      on conflict (participant_one, participant_two)
      do update set updated_at = now()
      returning id into direct_conversation;

      insert into public.direct_messages
        (conversation_id, sender_id, content, message_type, event_key, streak_id)
      values (
        direct_conversation,
        first_friend,
        'You both kept your ' || rebuilt_current_days::text || '-day streak!',
        'streak',
        'friendship-streak:' || target_streak::text || ':' || streak_day::text,
        target_streak
      )
      on conflict (event_key) where event_key is not null do nothing
      returning created_at into event_created_at;

      if event_created_at is not null then
        update public.direct_conversations
        set updated_at = event_created_at, last_message_at = event_created_at
        where id = direct_conversation;
      end if;
    end if;
  end if;

  return streak_day;
end;
$$;

revoke execute on function public.reconcile_friendship_streak_today(uuid) from public, anon, authenticated;

grant execute on function public.reconcile_friendship_streak_today(uuid) to service_role;
