-- Online poker (docs/online-plan.md). All amounts are integers: pence in real mode, plain chips in casual mode.
-- Phones can only READ these tables. Every change goes through the `poker` Edge Function, which uses the
-- service role and calls poker_load / poker_save below.

-- ---------------------------------------------------------------------------
-- Game nights and online sessions can both be live
-- ---------------------------------------------------------------------------

alter table public.games add column kind text not null default 'in_person' check (kind in ('in_person', 'online'));

drop index public.one_live_game;
create unique index one_live_game on public.games (kind) where status = 'live';

-- the in-person leaderboard ignores online sessions (they get their own in Phase O3).
-- Same columns as before. Keep the `with (...)` part whenever you edit this view.
create or replace view public.leaderboard with (security_invoker = true) as
select
  p.id,
  p.name,
  count(distinct gp.game_id)                            as games,
  coalesce(sum(bi.cnt), 0)                              as buy_ins,
  coalesce(sum(bi.cnt), 0) - count(distinct gp.game_id) as rebuys,
  coalesce(sum(bi.total), 0)                            as total_in_pence,
  coalesce(sum(gp.final_stack_pence - bi.total), 0)     as net_pence,
  p.is_regular
from public.players p
join public.game_players gp on gp.player_id = p.id
join public.games g on g.id = gp.game_id and g.status = 'finished' and g.kind = 'in_person'
join (
  select game_id, player_id, count(*) as cnt, sum(amount_pence) as total
  from public.buy_ins group by game_id, player_id
) bi on bi.game_id = gp.game_id and bi.player_id = gp.player_id
group by p.id, p.name, p.is_regular
order by net_pence desc;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.online_tables (
  id                        uuid primary key default gen_random_uuid(),
  mode                      text not null check (mode in ('real', 'casual')),
  small_blind               int  not null check (small_blind > 0),
  big_blind                 int  not null check (big_blind >= small_blind),
  min_buy_in                int  not null check (min_buy_in >= big_blind),
  max_buy_in                int  not null check (max_buy_in >= min_buy_in),
  turn_seconds              int  not null default 30 check (turn_seconds >= 5),
  time_bank_seconds         int  not null default 60 check (time_bank_seconds >= 0),
  disconnect_grace_seconds  int  not null default 60 check (disconnect_grace_seconds >= 0),
  status                    text not null default 'open' check (status in ('open', 'finished')),
  closing                   boolean not null default false,  -- End session pressed mid-hand
  host_player               uuid not null references public.players(id),
  game_id                   uuid references public.games(id), -- real mode: buy-ins and settle-up (Phase O3)
  button_player             uuid references public.players(id),
  next_hand_at              timestamptz,                      -- no new hand before this (pause after a hand)
  hand_count                int  not null default 0,
  version                   int  not null default 0,          -- bumped on every change; saves check it
  created_at                timestamptz not null default now(),
  finished_at               timestamptz
);
-- only ever one table at a time
create unique index one_open_table on public.online_tables (status) where status = 'open';

-- one row per player who has sat at the table. Leaving keeps the row (status 'left') for the results
create table public.online_seats (
  table_id           uuid not null references public.online_tables(id) on delete cascade,
  player_id          uuid not null references public.players(id),
  seat_order         int  not null,                 -- clockwise position; gaps are fine
  stack              int  not null check (stack >= 0),
  status             text not null default 'active' check (status in ('active', 'sitting_out', 'left')),
  timeouts           int  not null default 0,       -- out-of-time actions in a row
  time_bank_ms       int  not null check (time_bank_ms >= 0),
  bought_in          int  not null default 0 check (bought_in >= 0),
  cashed_out         int  not null default 0 check (cashed_out >= 0),
  sit_out_next_hand  boolean not null default false,
  sit_out_next_bb    boolean not null default false,
  leave_after_hand   boolean not null default false,
  leaving            boolean not null default false, -- left mid-hand: folds on their turn, out when it ends
  pending_top_up     int  not null default 0 check (pending_top_up >= 0),
  owes_big_blind     boolean not null default false, -- missed a hand: posts a big blind on return
  primary key (table_id, player_id)
);

-- heartbeats. Kept apart from online_seats so a heartbeat every 10s doesn't push a Realtime update to everyone
create table public.online_presence (
  table_id   uuid not null references public.online_tables(id) on delete cascade,
  player_id  uuid not null references public.players(id),
  last_seen  timestamptz not null default now(),
  primary key (table_id, player_id)
);

-- public hand state, readable by members, pushed by Realtime
create table public.online_hands (
  id               uuid primary key,
  table_id         uuid not null references public.online_tables(id) on delete cascade,
  hand_no          int  not null,
  state            jsonb not null,  -- board, bets, pots, whose turn, clock, hands shown at showdown. No secrets
  action_deadline  timestamptz,
  finished         boolean not null default false,
  created_at       timestamptz not null default now(),
  unique (table_id, hand_no)
);

-- the full hand: deck and everyone's hole cards. RLS on with NO policies: only the Edge Function can read it
create table public.online_hand_secrets (
  hand_id  uuid primary key references public.online_hands(id) on delete cascade,
  hand     jsonb not null
);

-- every action, for the hand log and for settling disputes
create table public.online_actions (
  hand_id     uuid not null references public.online_hands(id) on delete cascade,
  seq         int  not null,
  player_id   uuid not null references public.players(id),
  street      text not null,
  action      text not null,  -- post_sb, post_bb, fold, check, call, bet, raise, timeout_fold, timeout_check, return_uncalled
  amount      int  not null,
  created_at  timestamptz not null default now(),
  primary key (hand_id, seq)
);

-- ---------------------------------------------------------------------------
-- Security: members can read the public tables; nobody but the service role can write or see secrets
-- ---------------------------------------------------------------------------

alter table public.online_tables       enable row level security;
alter table public.online_seats        enable row level security;
alter table public.online_presence     enable row level security;  -- no policies
alter table public.online_hands        enable row level security;
alter table public.online_hand_secrets enable row level security;  -- no policies
alter table public.online_actions      enable row level security;

create policy "members read" on public.online_tables  for select to authenticated using (private.is_member());
create policy "members read" on public.online_seats   for select to authenticated using (private.is_member());
create policy "members read" on public.online_hands   for select to authenticated using (private.is_member());
create policy "members read" on public.online_actions for select to authenticated using (private.is_member());

revoke all on public.online_tables, public.online_seats, public.online_presence,
              public.online_hands, public.online_hand_secrets, public.online_actions
  from anon, authenticated;
grant select on public.online_tables, public.online_seats, public.online_hands, public.online_actions
  to authenticated;
grant all on public.online_tables, public.online_seats, public.online_presence,
             public.online_hands, public.online_hand_secrets, public.online_actions
  to service_role;

-- Realtime pushes row changes to phones (filtered by the read policies above)
alter publication supabase_realtime add table public.online_tables, public.online_seats, public.online_hands;

-- ---------------------------------------------------------------------------
-- Functions phones call
-- ---------------------------------------------------------------------------

-- Your own two cards for a hand. Null if you're not in it. Never anyone else's
create function public.my_hole_cards(hand_id uuid) returns text[]
language sql stable security definer set search_path = ''
as $$
  select array(select jsonb_array_elements_text(p -> 'hole'))
  from public.online_hand_secrets s,
       jsonb_array_elements(s.hand -> 'engine' -> 'players') p
  where s.hand_id = my_hole_cards.hand_id
    and private.is_member()
    and p ->> 'id' = private.my_player_id()::text
$$;

-- "Still here" heartbeat, every ~10s while the table is open. Returns the server time so the app can
-- correct for a clock that's a bit off. A plain database call, so it doesn't use Edge Function quota
create function public.poker_heartbeat(table_id uuid) returns timestamptz
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me uuid := private.my_player_id();
begin
  if not private.is_member() or me is null then
    raise exception 'Not a member';
  end if;

  if exists (
    select 1 from public.online_seats s
    where s.table_id = poker_heartbeat.table_id and s.player_id = me and s.status <> 'left'
  ) then
    insert into public.online_presence (table_id, player_id, last_seen)
    values (poker_heartbeat.table_id, me, now())
    on conflict on constraint online_presence_pkey do update set last_seen = now();
  end if;
  return now();
end;
$$;

revoke execute on function public.my_hole_cards(uuid) from public, anon;
revoke execute on function public.poker_heartbeat(uuid) from public, anon;
grant execute on function public.my_hole_cards(uuid) to authenticated;
grant execute on function public.poker_heartbeat(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Functions only the Edge Function (service role) calls
-- ---------------------------------------------------------------------------

-- Everything about a table in one consistent snapshot. p_table_id null = the open table.
-- Returns null if there's no such table
create function public.poker_load(p_table_id uuid) returns jsonb
language sql stable security invoker set search_path = ''
as $$
  with t as (
    select * from public.online_tables ot
    where (p_table_id is null and ot.status = 'open') or ot.id = p_table_id
    order by ot.created_at desc
    limit 1
  )
  select jsonb_build_object(
    'table', to_jsonb(t),
    'seats', coalesce((select jsonb_agg(to_jsonb(s)) from public.online_seats s where s.table_id = t.id), '[]'),
    'presence', coalesce((select jsonb_object_agg(p.player_id, p.last_seen)
                          from public.online_presence p where p.table_id = t.id), '{}'),
    'hand', (select hs.hand from public.online_hands h
             join public.online_hand_secrets hs on hs.hand_id = h.id
             where h.table_id = t.id order by h.hand_no desc limit 1),
    'now', now()
  )
  from t
$$;

-- Saves a change worked out by the Edge Function, all in one transaction.
-- Fails with 'state_changed' if anything else saved since p_version was loaded.
-- Arguments are built by toSave() in supabase/functions/_shared/poker/store.ts
create function public.poker_save(
  p_table jsonb, p_version int, p_seats jsonb, p_hands jsonb, p_actions jsonb, p_touch uuid
) returns int
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  v_table_id uuid := (p_table ->> 'id')::uuid;
  new_version int;
begin
  update public.online_tables t
  set status        = p_table ->> 'status',
      closing       = (p_table ->> 'closing')::boolean,
      button_player = (p_table ->> 'button_player')::uuid,
      next_hand_at  = (p_table ->> 'next_hand_at')::timestamptz,
      hand_count    = (p_table ->> 'hand_count')::int,
      finished_at   = case when p_table ->> 'status' = 'finished' then coalesce(t.finished_at, now()) end,
      version       = t.version + 1
  where t.id = v_table_id and t.version = p_version
  returning t.version into new_version;

  if new_version is null then
    raise exception 'state_changed';
  end if;

  insert into public.online_seats as s (
    table_id, player_id, seat_order, stack, status, timeouts, time_bank_ms, bought_in, cashed_out,
    sit_out_next_hand, sit_out_next_bb, leave_after_hand, leaving, pending_top_up, owes_big_blind
  )
  select v_table_id, x.player_id, x.seat_order, x.stack, x.status, x.timeouts, x.time_bank_ms, x.bought_in,
         x.cashed_out, x.sit_out_next_hand, x.sit_out_next_bb, x.leave_after_hand, x.leaving,
         x.pending_top_up, x.owes_big_blind
  from jsonb_to_recordset(p_seats) as x(
    player_id uuid, seat_order int, stack int, status text, timeouts int, time_bank_ms int, bought_in int,
    cashed_out int, sit_out_next_hand boolean, sit_out_next_bb boolean, leave_after_hand boolean,
    leaving boolean, pending_top_up int, owes_big_blind boolean
  )
  on conflict on constraint online_seats_pkey do update set
    seat_order = excluded.seat_order, stack = excluded.stack, status = excluded.status,
    timeouts = excluded.timeouts, time_bank_ms = excluded.time_bank_ms, bought_in = excluded.bought_in,
    cashed_out = excluded.cashed_out, sit_out_next_hand = excluded.sit_out_next_hand,
    sit_out_next_bb = excluded.sit_out_next_bb, leave_after_hand = excluded.leave_after_hand,
    leaving = excluded.leaving, pending_top_up = excluded.pending_top_up,
    owes_big_blind = excluded.owes_big_blind;

  insert into public.online_hands as h (id, table_id, hand_no, state, action_deadline, finished)
  select x.id, v_table_id, x.hand_no, x.state, x.action_deadline, x.finished
  from jsonb_to_recordset(p_hands) as x(id uuid, hand_no int, state jsonb, action_deadline timestamptz, finished boolean)
  on conflict on constraint online_hands_pkey do update set
    state = excluded.state, action_deadline = excluded.action_deadline, finished = excluded.finished;

  insert into public.online_hand_secrets as hs (hand_id, hand)
  select x.id, x.secret
  from jsonb_to_recordset(p_hands) as x(id uuid, secret jsonb)
  on conflict on constraint online_hand_secrets_pkey do update set hand = excluded.hand;

  insert into public.online_actions (hand_id, seq, player_id, street, action, amount)
  select x.hand_id, x.seq, x.player_id, x.street, x.action, x.amount
  from jsonb_to_recordset(p_actions) as x(hand_id uuid, seq int, player_id uuid, street text, action text, amount int);

  -- acting proves you're connected
  if p_touch is not null then
    insert into public.online_presence (table_id, player_id, last_seen)
    values (v_table_id, p_touch, now())
    on conflict on constraint online_presence_pkey do update set last_seen = now();
  end if;

  return new_version;
end;
$$;

revoke execute on function public.poker_load(uuid) from public, anon, authenticated;
revoke execute on function public.poker_save(jsonb, int, jsonb, jsonb, jsonb, uuid) from public, anon, authenticated;
grant execute on function public.poker_load(uuid) to service_role;
grant execute on function public.poker_save(jsonb, int, jsonb, jsonb, jsonb, uuid) to service_role;
