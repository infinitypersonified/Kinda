-- Completing any task counts as that person's daily friendship-streak check-in.
-- When both friends have completed a task on the shared streak day, write one
-- idempotent system event into their direct conversation.

alter table public.direct_messages
  add column if not exists message_type text not null default 'user',
  add column if not exists event_key text,
  add column if not exists streak_id uuid references public.friendship_streaks(id) on delete set null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'direct_messages_message_type_check'
      and conrelid = 'public.direct_messages'::regclass
  ) then
    alter table public.direct_messages
      add constraint direct_messages_message_type_check
      check (message_type in ('user', 'streak'));
  end if;
end;
$$;

create unique index if not exists direct_messages_event_key_uidx
  on public.direct_messages (event_key)
  where event_key is not null;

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

revoke execute on function private.record_task_friendship_streak() from public, anon, authenticated;
grant execute on function private.record_task_friendship_streak() to service_role;

drop trigger if exists activities_record_friendship_streak on public.activities;
create trigger activities_record_friendship_streak
  after insert on public.activities
  for each row execute function private.record_task_friendship_streak();
