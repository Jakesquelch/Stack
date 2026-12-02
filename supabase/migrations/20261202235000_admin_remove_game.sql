-- The admin phone can remove a finished game from History (say a test or a mistake).
-- It's marked 'cancelled' rather than deleted, so it drops out of History, the leaderboard, the monthly tab
-- and the awards (they only count finished games), but nothing is lost: to bring one back, set its status
-- to 'finished' again in the Supabase Table Editor.

create function public.remove_game(game_id uuid) returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  if not private.is_admin() then
    raise exception 'Only the admin can remove games';
  end if;

  update public.games g set status = 'cancelled'
  where g.id = remove_game.game_id and g.status = 'finished';
  if not found then
    raise exception 'Only a finished game can be removed';
  end if;
end;
$$;

revoke execute on function public.remove_game(uuid) from public, anon;
grant execute on function public.remove_game(uuid) to authenticated;
