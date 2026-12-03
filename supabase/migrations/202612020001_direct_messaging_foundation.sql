-- Direct messaging foundation. Circle messages remain in public.messages.
-- Writes are intentionally routed through the authenticated Edge Function so
-- friendship and participant checks stay authoritative on the server.

create table if not exists public.direct_conversations (
  id uuid primary key default gen_random_uuid(),
  participant_one uuid not null references auth.users(id) on delete cascade,
  participant_two uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_message_at timestamptz,
  check (participant_one <> participant_two),
  check (participant_one < participant_two),
  unique (participant_one, participant_two)
);

create table if not exists public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.direct_conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  content text not null check (char_length(content) between 1 and 2000),
  reply_to uuid references public.direct_messages(id) on delete set null,
  edited_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.direct_message_reactions (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.direct_messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  emoji text not null check (char_length(emoji) between 1 and 16),
  created_at timestamptz not null default now(),
  unique (message_id, user_id, emoji)
);

create table if not exists public.direct_conversation_reads (
  conversation_id uuid not null references public.direct_conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);

create index if not exists direct_messages_conversation_created_idx
  on public.direct_messages (conversation_id, created_at desc);
create index if not exists direct_messages_sender_created_idx
  on public.direct_messages (sender_id, created_at desc);
create index if not exists direct_conversation_reads_user_idx
  on public.direct_conversation_reads (user_id, read_at desc);

alter table public.direct_conversations enable row level security;
alter table public.direct_messages enable row level security;
alter table public.direct_message_reactions enable row level security;
alter table public.direct_conversation_reads enable row level security;

create or replace function private.is_direct_conversation_member(target_conversation uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.direct_conversations c
    where c.id = target_conversation
      and ((select auth.uid()) = c.participant_one or (select auth.uid()) = c.participant_two)
  )
$$;

revoke execute on function private.is_direct_conversation_member(uuid) from public, anon;
grant execute on function private.is_direct_conversation_member(uuid) to authenticated;

-- The browser needs read access for Realtime delivery. All writes remain in
-- the Edge Function, which checks accepted friendship and ownership.
grant select on public.direct_conversations, public.direct_messages,
  public.direct_message_reactions, public.direct_conversation_reads to authenticated;

create policy "direct conversations read members" on public.direct_conversations
  for select to authenticated
  using ((select private.is_direct_conversation_member(id)));

create policy "direct messages read members" on public.direct_messages
  for select to authenticated
  using ((select private.is_direct_conversation_member(conversation_id)));

create policy "direct reactions read members" on public.direct_message_reactions
  for select to authenticated
  using (exists (
    select 1 from public.direct_messages m
    where m.id = message_id
      and (select private.is_direct_conversation_member(m.conversation_id))
  ));

create policy "direct reads read members" on public.direct_conversation_reads
  for select to authenticated
  using ((select private.is_direct_conversation_member(conversation_id)));

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'direct_messages'
    ) then
      execute 'alter publication supabase_realtime add table public.direct_messages';
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'direct_conversation_reads'
    ) then
      execute 'alter publication supabase_realtime add table public.direct_conversation_reads';
    end if;
  end if;
end $$;
