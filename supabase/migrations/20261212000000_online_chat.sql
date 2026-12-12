-- Table chat: short messages anyone at (or watching) the online table can send. Members can read them,
-- and the only way to write one is send_chat below, which fills in who sent it.

create table public.online_chat (
  id          bigint generated always as identity primary key,
  table_id    uuid not null references public.online_tables(id) on delete cascade,
  player_id   uuid not null references public.players(id),
  body        text not null check (char_length(body) between 1 and 200),
  created_at  timestamptz not null default now()
);
create index online_chat_table on public.online_chat (table_id, id desc);

alter table public.online_chat enable row level security;
create policy "members read" on public.online_chat for select to authenticated using (private.is_member());

revoke all on public.online_chat from anon, authenticated;
grant select on public.online_chat to authenticated;
grant all on public.online_chat to service_role;

alter publication supabase_realtime add table public.online_chat;

-- Sends a chat message to an open table as the player picked on this phone. Trims it first; empty or
-- over 200 characters is refused
create function public.send_chat(table_id uuid, body text) returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me uuid := private.my_player_id();
  msg text := btrim(send_chat.body);
begin
  if not private.is_member() or me is null then
    raise exception 'Not a member';
  end if;
  if msg = '' or char_length(msg) > 200 then
    raise exception 'Messages are 1 to 200 characters';
  end if;
  if not exists (select 1 from public.online_tables t where t.id = send_chat.table_id and t.status = 'open') then
    raise exception 'The table is closed';
  end if;

  insert into public.online_chat (table_id, player_id, body) values (send_chat.table_id, me, msg);
end;
$$;

revoke execute on function public.send_chat(uuid, text) from public, anon;
grant execute on function public.send_chat(uuid, text) to authenticated;
