-- Online poker, Phase O3: real-money tables (docs/online-plan.md §5 "Real mode reuses the game-night tables").
-- A real table has its own games row (kind 'online'). The poker Edge Function writes its buy-ins and final
-- stacks as they happen, and settles it with finish_game when the session ends, all inside poker_save's
-- transaction. If the stacks ever didn't balance, finish_game fails, nothing is saved and the table stays open.

-- poker_save calls this as the service role
grant execute on function public.finish_game(uuid, jsonb) to service_role;

-- Opens a table. Real mode (p_table.game_id set) also starts its games row, in the same transaction.
-- Fails with one_open_table if a table is already open (or one_live_game if a real session is still live).
-- p_table is built by tableRow() in supabase/functions/_shared/poker/store.ts
create function public.poker_create(p_table jsonb, p_default_buy_in int) returns void
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  v_game uuid := (p_table ->> 'game_id')::uuid;
begin
  if v_game is not null then
    insert into public.games (id, default_buy_in_pence, kind)
    values (v_game, p_default_buy_in, 'online');
  end if;

  insert into public.online_tables (
    id, mode, small_blind, big_blind, min_buy_in, max_buy_in, turn_seconds, time_bank_seconds,
    disconnect_grace_seconds, host_player, game_id
  )
  values (
    (p_table ->> 'id')::uuid, p_table ->> 'mode', (p_table ->> 'small_blind')::int, (p_table ->> 'big_blind')::int,
    (p_table ->> 'min_buy_in')::int, (p_table ->> 'max_buy_in')::int, (p_table ->> 'turn_seconds')::int,
    (p_table ->> 'time_bank_seconds')::int, (p_table ->> 'disconnect_grace_seconds')::int,
    (p_table ->> 'host_player')::uuid, v_game
  );
end;
$$;

revoke execute on function public.poker_create(jsonb, int) from public, anon, authenticated;
grant execute on function public.poker_create(jsonb, int) to service_role;

-- poker_save gains p_money (null for casual tables, see Money in store.ts):
--   { game_id, players: [{ player_id, final_stack }], buy_ins: [{ player_id, amount }], transfers: [...] | null }
drop function public.poker_save(jsonb, int, jsonb, jsonb, jsonb, uuid);

create function public.poker_save(
  p_table jsonb, p_version int, p_seats jsonb, p_hands jsonb, p_actions jsonb, p_touch uuid, p_money jsonb default null
) returns int
language plpgsql volatile security invoker set search_path = ''
as $$
declare
  v_table_id uuid := (p_table ->> 'id')::uuid;
  v_game uuid;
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

  -- real mode: the session's game. Must be this table's own game
  if p_money is not null then
    v_game := (p_money ->> 'game_id')::uuid;
    if not exists (select 1 from public.online_tables t where t.id = v_table_id and t.game_id = v_game) then
      raise exception 'Wrong game for this table';
    end if;

    -- players first: buy_ins need a game_players row
    insert into public.game_players as gp (game_id, player_id, final_stack_pence)
    select v_game, x.player_id, x.final_stack
    from jsonb_to_recordset(p_money -> 'players') as x(player_id uuid, final_stack int)
    on conflict on constraint game_players_pkey do update set final_stack_pence = excluded.final_stack_pence;

    -- online, everyone puts in their own money
    insert into public.buy_ins (game_id, player_id, amount_pence, recorded_by)
    select v_game, x.player_id, x.amount, x.player_id
    from jsonb_to_recordset(p_money -> 'buy_ins') as x(player_id uuid, amount int);

    -- End session: checks every stack is in and everything balances, saves the transfers, marks it finished
    if jsonb_typeof(p_money -> 'transfers') = 'array' then
      perform public.finish_game(v_game, p_money -> 'transfers');
    end if;
  end if;

  -- acting proves you're connected
  if p_touch is not null then
    insert into public.online_presence (table_id, player_id, last_seen)
    values (v_table_id, p_touch, now())
    on conflict on constraint online_presence_pkey do update set last_seen = now();
  end if;

  return new_version;
end;
$$;

revoke execute on function public.poker_save(jsonb, int, jsonb, jsonb, jsonb, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.poker_save(jsonb, int, jsonb, jsonb, jsonb, uuid, jsonb) to service_role;
