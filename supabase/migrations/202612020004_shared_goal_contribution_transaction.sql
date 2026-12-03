create or replace function private.contribute_shared_goal(target_goal uuid, actor uuid, increment numeric)
returns table (id uuid, current_value numeric, target_value numeric, status text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  member_contribution numeric;
  goal_target numeric;
  goal_current numeric;
  goal_status text;
begin
  if increment <= 0 then raise exception 'Contribution must be greater than zero'; end if;
  select contribution into member_contribution
    from public.shared_goal_members
    where goal_id = target_goal and user_id = actor
    for update;
  if not found then raise exception 'You are not part of this shared goal'; end if;
  select current_value, target_value, status into goal_current, goal_target, goal_status
    from public.shared_goals where id = target_goal for update;
  if not found then raise exception 'Shared goal not found'; end if;
  update public.shared_goal_members set contribution = member_contribution + increment
    where goal_id = target_goal and user_id = actor;
  return query update public.shared_goals
    set current_value = least(goal_target, goal_current + increment),
        status = case when goal_current + increment >= goal_target then 'completed' else goal_status end,
        updated_at = now()
    where shared_goals.id = target_goal
    returning shared_goals.id, shared_goals.current_value, shared_goals.target_value, shared_goals.status;
end;
$$;
revoke execute on function private.contribute_shared_goal(uuid, uuid, numeric) from public, anon;
grant execute on function private.contribute_shared_goal(uuid, uuid, numeric) to service_role;
