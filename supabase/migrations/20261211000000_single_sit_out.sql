-- One "Sit out" button instead of "Sit out next hand" and "Sit out next big blind": you sit out until you
-- come back, so sit_out_next_bb goes. sit_out_next_hand stays: it's a sit-out asked for mid-hand, applied
-- when the hand ends. Same poker_save signature as before, so its grants still apply.
-- Run this before deploying the poker function: the old function's extra key is ignored, but the new one
-- would fail against the old poker_save.

create or replace function public.poker_save(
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
    sit_out_next_hand, leave_after_hand, leaving, pending_top_up, owes_big_blind
  )
  select v_table_id, x.player_id, x.seat_order, x.stack, x.status, x.timeouts, x.time_bank_ms, x.bought_in,
         x.cashed_out, x.sit_out_next_hand, x.leave_after_hand, x.leaving,
         x.pending_top_up, x.owes_big_blind
  from jsonb_to_recordset(p_seats) as x(
    player_id uuid, seat_order int, stack int, status text, timeouts int, time_bank_ms int, bought_in int,
    cashed_out int, sit_out_next_hand boolean, leave_after_hand boolean,
    leaving boolean, pending_top_up int, owes_big_blind boolean
  )
  on conflict on constraint online_seats_pkey do update set
    seat_order = excluded.seat_order, stack = excluded.stack, status = excluded.status,
    timeouts = excluded.timeouts, time_bank_ms = excluded.time_bank_ms, bought_in = excluded.bought_in,
    cashed_out = excluded.cashed_out, sit_out_next_hand = excluded.sit_out_next_hand,
    leave_after_hand = excluded.leave_after_hand,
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

    -- End session with no hand ever dealt (say someone sat down alone): cancelled, so it stays out of
    -- History and the leaderboard. Otherwise finish_game checks every stack is in and everything balances,
    -- saves the transfers and marks it finished
    if coalesce((p_money ->> 'cancel')::boolean, false) then
      update public.games g set status = 'cancelled', finished_at = now()
      where g.id = v_game and g.status = 'live';
    elsif jsonb_typeof(p_money -> 'transfers') = 'array' then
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

alter table public.online_seats drop column sit_out_next_bb;
