-- Additive repair for projects where the authoritative friendship growth
-- migration was not applied completely. Existing values are preserved.
alter table public.friendship_streaks
  add column if not exists current_days integer not null default 0
    check (current_days >= 0),
  add column if not exists best_days integer not null default 0
    check (best_days >= current_days),
  add column if not exists last_completed_on date;
