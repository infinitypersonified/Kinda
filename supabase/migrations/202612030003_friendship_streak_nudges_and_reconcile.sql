-- Let shared streaks reconcile tasks completed earlier on the current streak day,
-- and attach encouragement nudges to a streak even when there is no shared task.

alter table public.nudges
  alter column task_id drop not null,
  add column if not exists streak_id uuid references public.friendship_streaks(id) on delete cascade,
  add column if not exists streak_day date;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'nudges_task_or_streak_check'
      and conrelid = 'public.nudges'::regclass
  ) then
    alter table public.nudges
      add constraint nudges_task_or_streak_check
      check (task_id is not null or streak_id is not null);
  end if;
end;
$$;

create unique index if not exists nudges_friendship_streak_day_unique
  on public.nudges (streak_id, from_user_id, streak_day)
  where streak_id is not null;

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

revoke execute on function public.reconcile_friendship_streak_today(uuid)
  from public, anon, authenticated;
grant execute on function public.reconcile_friendship_streak_today(uuid)
  to service_role;
