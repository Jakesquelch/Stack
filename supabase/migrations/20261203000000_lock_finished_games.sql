-- Finished games can't be changed or deleted through the API.
--
-- Until now every crew member could insert, update and delete any row in games, game_players, buy_ins and
-- settlements, so someone with the passphrase could rewrite History by calling the API directly. The app
-- itself only ever writes while a game is live (buy-ins, stacks, cancelling, settling), so the rules now say
-- exactly that:
--   games         read; start one; change only status / finished_at, and only while it's live. Never delete
--   game_players  read; add, update while their game is live. Never delete
--   buy_ins       read; add, edit, delete while their game is live
--   settlements   read; add while their game is live (finish_game does this just before marking it finished)
-- Removing a finished game is the admin's remove_game(), which runs with its own rights. The poker Edge
-- Function uses the service role, which RLS doesn't apply to.

-- true if the game is live. Security definer so policies on other tables can check it cheaply
create function private.game_is_live(game_id uuid) returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.games g where g.id = game_is_live.game_id and g.status = 'live') $$;

revoke execute on function private.game_is_live(uuid) from public;
grant execute on function private.game_is_live(uuid) to authenticated;

drop policy "members only" on public.games;
drop policy "members only" on public.game_players;
drop policy "members only" on public.buy_ins;
drop policy "members only" on public.settlements;

-- games
create policy "members read" on public.games for select to authenticated
  using (private.is_member());
create policy "members start" on public.games for insert to authenticated
  with check (private.is_member() and status = 'live');
create policy "members change live" on public.games for update to authenticated
  using (private.is_member() and status = 'live')
  with check (private.is_member());

-- game_players
create policy "members read" on public.game_players for select to authenticated
  using (private.is_member());
create policy "members add to live" on public.game_players for insert to authenticated
  with check (private.is_member() and private.game_is_live(game_id));
create policy "members change live" on public.game_players for update to authenticated
  using (private.is_member() and private.game_is_live(game_id))
  with check (private.is_member() and private.game_is_live(game_id));

-- buy_ins
create policy "members read" on public.buy_ins for select to authenticated
  using (private.is_member());
create policy "members add to live" on public.buy_ins for insert to authenticated
  with check (private.is_member() and private.game_is_live(game_id));
create policy "members change live" on public.buy_ins for update to authenticated
  using (private.is_member() and private.game_is_live(game_id))
  with check (private.is_member() and private.game_is_live(game_id));
create policy "members remove from live" on public.buy_ins for delete to authenticated
  using (private.is_member() and private.game_is_live(game_id));

-- settlements
create policy "members read" on public.settlements for select to authenticated
  using (private.is_member());
create policy "members add to live" on public.settlements for insert to authenticated
  with check (private.is_member() and private.game_is_live(game_id));

-- and the matching grants, so anything else is refused outright rather than quietly matching no rows
revoke insert, update, delete on public.games, public.game_players, public.settlements from authenticated;
grant insert on public.games, public.game_players, public.settlements to authenticated;
grant update (status, finished_at) on public.games to authenticated;
-- the whole row: the Final stacks screen upserts, which sets every column it sends (the policy keeps it to live games)
grant update on public.game_players to authenticated;
