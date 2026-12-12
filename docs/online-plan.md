# Online Poker — Feature Plan

An online No-Limit Texas Hold'em table inside Stack, so the crew can play from their own phones/laptops when we can't meet up. The in-person cash game tracker stays the main feature. Online play sits behind one button on the Game tab.

Companion to [plan.md](plan.md). Everything there (passphrase, anonymous sign-ins, members, pence, settle-up) still applies.

---

## 1. Principles

- **The tracker comes first.** Online poker must not add clutter to the 3-tab app. One entry point, and a full-screen table you can leave.
- **The server deals.** Phones/laptops never see the deck or anyone else's cards. Every action is checked by the server, so nobody can cheat by editing the app.
- **Chips never appear or vanish.** Total chips on the table always equal total bought in. That makes real-money settle-up automatic: no miscounting at the end.
- **Same settle-up as game night.** Real-money sessions end with the existing settle page and transfers in the group chat. No money is held by the app.
- **£0 to run.** Fits within the Supabase free tier (Edge Functions, Realtime, Postgres).
- **Laptop first.** The crew will mostly play on laptops, so the table is designed for a wide browser window with keyboard shortcuts. A simpler portrait layout follows so it's still playable on a phone.

### Modes
| Mode | Chips are | At the end |
|---|---|---|
| **Real** | Pence (£20 buy-in = 2,000 chips, 10p/20p blinds) | Settle page, transfers, saved to History, counts on the **online** leaderboard |
| **Casual** | Play chips with no £ value | Results shown, nothing owed. No settle-up, no history, no leaderboard |

---

## 2. How it works (user flow)

### Opening a table
1. Game tab → small **Play online** button (below Start game / the live game).
2. If no table is open: **Create table**. Pick:
   - Mode: Real or Casual
   - Blinds (default 10p/20p; casual: 10/20)
   - Buy-in range (default £15–£30)
   - Turn timer (default 30s)
3. Only one online table at a time (like the in-person game). Others see **Join table**.

### Sitting down
1. Tap **Sit down** (there are no empty seats drawn), then choose a buy-in:
   - A slider from the min to the max buy-in in £1 steps, starting at **£20**.
   - A box next to it to type an exact amount (the existing `MoneyInput`), checked against the range.
   - Real mode: this is recorded as a buy-in, exactly like a rebuy on game night.
   - Mid-session joiners are seated just to the **right of the button**, so the blinds reach them within a hand or two and nobody can skip them (see section 6).
2. A hand starts automatically once 2+ players are seated and not sitting out.

### Playing a hand
- Your two cards are shown big at the bottom. Board in the middle, seats around an oval.
- When it's your turn, the action bar appears: **Fold**, **Check / Call £x**, **Raise**.
  - Raise opens a slider with quick picks: **min**, **½ pot**, **pot**, **all-in**.
  - Optional pre-actions while waiting: **Check/Fold**, **Call any** (nice-to-have, Phase O4).
- 30s turn clock, then your time bank, then auto check/fold. Disconnected players get a 60s grace period. See **Timer, time bank and disconnects** below.
- At showdown all remaining hands are shown, winners highlighted, pot animates to them. Next hand starts after ~5s.

### Timer, time bank and disconnects
- **Turn clock: 30s.** Everyone sees a ring/bar shrinking around the active player's seat. On your own turn there's also a big countdown next to the action buttons. Amber + warning sound at **10s**, red at 5s.
- **Time bank: 60s per player per session.** When your 30s runs out and you're connected, your time bank kicks in automatically ("Time bank 0:42" on your seat) and counts down only while you use it. Whatever you don't use is kept for later hands. It doesn't refill. (Starting value is a table setting, so profiles can change it later.)
- **Out of time** (turn clock and time bank both used up) → the server **checks** if it's free, otherwise **folds**. Two of these in a row → **sitting out**.
- **"Still here" heartbeat:** while the table is open, the app calls a tiny database function every ~10s that updates your `last_seen`. No heartbeat for 20s = disconnected. These are plain database calls, not Edge Function calls, so they're free.
- **Disconnected on your turn:** instead of the time bank, the table waits up to **60s more** and shows "Dave is reconnecting… 0:45". Come back in time and you take your turn. If not, you're checked/folded and **sat out immediately**, so a missing player doesn't stall every hand. Tap **I'm back** when you return. One grace period per hand, so dropping your wifi isn't a way to get extra thinking time.
- **Clocks agree:** deadlines are server timestamps. Each response includes the server's time, so the app corrects for a laptop clock that's a bit off.

### Sounds
Three short, quiet sounds, plus a **mute** toggle (remembered on that device):
1. **Your turn:** soft chime.
2. **10 seconds left:** tick.
3. **You win a pot:** short chip sound.

On a laptop the tab title also flashes **● Your turn** so you notice from another tab. Browsers only allow sound after you've clicked on the page; clicking **Sit down** takes care of that.

### Between hands
- **Top up:** same slider + box, capped so your stack can't go over the max buy-in (real mode: another buy-in row).
- **Sit out / I'm back.**
- **Table options drawer** (chevron, bottom-left): **Sit out next hand**, **Sit out next big blind**, **Leave after this hand**, **Top up**.
  - Sitting out never dodges the blinds: when you come back you **post the big blind** before you're dealt in, whichever way you sat out.
- **Leave table:** your stack is locked in as your cash-out (like cashing out early on game night). If you leave mid-hand you fold first.

### Table chat
- A small chat button next to mute in the top bar. It opens a compact panel under the top bar: the last 50 messages and a box to type in (Enter sends, Esc closes). Anyone at the table can chat, watchers included.
- While it's closed, a new message from someone else shows for 5s under the button, and the button keeps a count of messages you haven't seen. Messages from before you arrived don't count.
- Messages are 1 to 200 characters and can only be sent while the table is open. Typing in the chat never triggers the F / C / R shortcuts.

### Ending the session
- The host (whoever created the table) taps **End session**, only between hands.
- Everyone still seated is cashed out at their current stack.
- **Real mode:** the existing settle screen appears with nets and transfers, plus **Copy** for the group chat. The session is saved to History like any game.
- **Casual mode:** a results list (+/− chips). Nothing saved to History or the leaderboard.

---

## 3. Screens

No new tab. New routes:

| Route | Contents |
|---|---|
| `/online` | Lobby: open table (join / watch) or Create table |
| `/online/table` | Full-screen table. Back arrow returns to the Game tab; the bottom nav is hidden here to give the table room |

The **online leaderboard** lives on the existing Leaderboard tab behind an **In person / Online** switch at the top, so no new tab. It's the same page as the home-game one: all-time and monthly views, badges and awards, built from real-mode online games only. It uses the same regulars/occasional list.

### Table layout — laptop (main target)
**Chosen design: D3 "Lounge"** on the design canvas (https://claude.ai/artifact/DPM6t2G4GscDgjr8Z11wri#artboard-Lounge3).
- Charcoal room, black top bar (menu, mute, "Stack Online · 10p / 20p", **Hand log** button).
- Stadium table: dark rail, green felt band, inner felt, faint "STACK · No Limit Hold'em · stakes" on the felt.
- **Only seated players are drawn** (2–9). No empty chairs; watchers get a **Sit down** button, which opens the buy-in picker (slider £15–£30 from £20, or type an amount).
- **Name plates:** square avatar block (initial), name, divider, stack in green. Players still in the hand have two face-down cards tucked behind their plate; folded / sitting-out players are dimmed with a small tag.
- **Cards:** big rank top-left with a small suit under it, large suit bottom-right. Your two cards are large and fanned behind your plate at the bottom centre.
- Bets shown as a chip + amount in front of the player; **Pot** pill above the board.
- **Actions (bottom right):** quick bets **⅓ Pot / ½ Pot / ¾ Pot / Pot / All-in**, amount box, slider, then raised **Fold** / **Call x** / **Raise to x** buttons with two-line labels.
- **Hand log:** hidden by default; the top-bar button slides it in from the right.
- **Keyboard shortcuts:** `F` fold, `C` check/call, `R` raise (opens slider, arrow keys adjust, `Enter` confirms), `Esc` cancels. Shown as small hints on the buttons.

### Table layout — phone (portrait, simpler)
```
┌─────────────────────────────┐
│ ←  10p/20p · Real   ⏱ 30s   │
│        [Al £18.40]          │
│  [Bo £7.20]      [Cy £22]   │
│                             │
│     🂠 🂠 🂠  ·  ·             │
│        In pot £3.40         │
│  [Di £0 all-in]  [Ed out]   │
│                             │
│      You  £19.60  (BTN)     │
│       [ A♠ ] [ K♥ ]         │
├─────────────────────────────┤
│ [ Fold ] [ Call 40p ] [Raise]│
└─────────────────────────────┘
```
- Same rules as laptop: only seated players drawn, your seat always at the bottom, others rotate around.
- Each seat: name, stack, last action ("Raise 80p"), dealer/blind chip, cards face down or shown.
- Real mode shows £; casual mode shows plain chip numbers.
- Our own look, built with the existing Tailwind styles. Don't copy any other poker site's art or branding.

---

## 4. Architecture

```
Phone ──(act / sit / leave)──▶ Edge Function `poker` ──▶ Postgres (state + secrets)
  ▲                                                        │
  └──────────── Supabase Realtime (public state) ◀─────────┘
```

- **Game engine:** pure TypeScript, no I/O, in `supabase/functions/_shared/poker/`. Unit tested with Vitest like `settle.ts`.
  - `deck.ts`: 52 cards, Fisher–Yates shuffle using `crypto.getRandomValues` (unbiased, rejection sampling).
  - `evaluate.ts`: best 5 of 7 cards, returns a comparable rank (category + kickers).
  - `engine.ts`: `applyAction(state, action) → state`, blinds, betting rounds, min-raise rules, side pots, showdown, odd chips.
- **Edge Function `poker`** (Deno, free tier 500k calls/month): the only thing that changes game state. It:
  1. Checks the caller is a member and finds their player from the JWT.
  2. Loads the hand state + secrets with the service role key.
  3. Runs the engine; rejects illegal actions ("not your turn", "raise too small").
  4. Saves with `where version = n` so two simultaneous taps can't both apply (the loser gets "state changed, try again" and the app just refreshes).
- **Realtime:** phones subscribe to `online_hands` and `online_seats` row changes for the open table. Members can read these under RLS; they contain nothing secret.
- **Your hole cards:** fetched from the `my_hole_cards(hand_id)` database function, which returns only the caller's two cards.
- **Timers without a server running all the time:** the public state has `action_deadline` and `next_hand_at`. When a phone sees the deadline pass, it calls `poker` with `{ type: 'tick' }`. The server checks the time itself and applies the auto check/fold or deals the next hand. If every phone is closed, nothing needs to happen anyway.

### Why an Edge Function rather than SQL functions
The current app does its writes in SQL functions, which is great for simple steps. Poker rules (side pots, hand ranking, raise rules) are a lot of logic. In TypeScript it's far easier to write and test with Vitest, including random-game tests like the 2,000-game settle test.

---

## 5. Data model

All amounts are integers: **pence in real mode**, plain chips in casual mode.

```sql
create table online_tables (
  id               uuid primary key default gen_random_uuid(),
  mode             text not null check (mode in ('real','casual')),
  small_blind      int  not null check (small_blind > 0),
  big_blind        int  not null check (big_blind >= small_blind),
  min_buy_in       int  not null,
  max_buy_in       int  not null check (max_buy_in >= min_buy_in),
  turn_seconds     int  not null default 30,
  time_bank_seconds int not null default 60,   -- each player's starting time bank
  disconnect_grace_seconds int not null default 60,
  status           text not null default 'open' check (status in ('open','finished')),
  host_player      uuid not null references players(id),
  game_id          uuid references games(id),   -- real mode: the games row used for buy-ins + settle-up
  created_at       timestamptz not null default now()
);
create unique index one_open_table on online_tables (status) where status = 'open';

create table online_seats (
  table_id     uuid references online_tables(id) on delete cascade,
  seat         int  check (seat between 0 and 8),
  player_id    uuid not null references players(id),
  stack        int  not null check (stack >= 0),
  status       text not null default 'active' check (status in ('active','sitting_out')),
  timeouts     int  not null default 0,          -- out-of-time actions in a row
  time_bank_ms int  not null,                    -- what's left of this player's time bank
  last_seen    timestamptz not null default now(), -- heartbeat; stale for 20s = disconnected
  primary key (table_id, seat),
  unique (table_id, player_id)
);

-- public hand state, readable by members, pushed by Realtime
create table online_hands (
  id               uuid primary key default gen_random_uuid(),
  table_id         uuid not null references online_tables(id) on delete cascade,
  hand_no          int  not null,
  state            jsonb not null,   -- button, board, bets, pots, whose turn, revealed showdown cards
  version          int  not null default 0,
  action_deadline  timestamptz,
  next_hand_at     timestamptz,
  finished         boolean not null default false,
  unique (table_id, hand_no)
);

-- the deck and everyone's hole cards. RLS on, NO policies: only the Edge Function (service role) can read it
create table online_hand_secrets (
  hand_id     uuid primary key references online_hands(id) on delete cascade,
  deck        text[] not null,
  hole_cards  jsonb  not null      -- { player_id: ["As","Kh"] }
);

-- every action, for the hand log and for debugging disputes
create table online_actions (
  hand_id     uuid references online_hands(id) on delete cascade,
  seq         int,
  player_id   uuid references players(id),
  street      text not null,       -- preflop / flop / turn / river
  action      text not null,       -- post_sb, post_bb, fold, check, call, bet, raise, timeout_fold, timeout_check
  amount      int,
  created_at  timestamptz not null default now(),
  primary key (hand_id, seq)
);

-- table chat. Members read it; the only way to write is send_chat(table_id, body), which fills in the sender
create table online_chat (
  id          bigint generated always as identity primary key,
  table_id    uuid not null references online_tables(id) on delete cascade,
  player_id   uuid not null references players(id),
  body        text not null check (char_length(body) between 1 and 200),
  created_at  timestamptz not null default now()
);
```

### Real mode reuses the game-night tables
- Creating a real table also creates a `games` row with a new `kind = 'online'` column (existing rows become `'in_person'`).
- **Migration change:** `one_live_game` becomes unique on `(kind)` where live, so an online session and a game night can both be live. The Game tab's live-game query (`useLiveGame` in `src/lib/api.ts`, which uses `.maybeSingle()` and would error with two live games) filters to `kind = 'in_person'`. A game night and an online session can then run at the same time.
- Sit down / top up → `buy_ins` row. Leave / End session → `game_players.final_stack_pence = stack`.
- End session → `settle()` + the existing `finish_game`. Its "nets must sum to zero" check always passes because chips are conserved. If it ever fails, that's an engine bug and the session stays open.
- History shows online sessions with an "Online" label. The existing `leaderboard` view and monthly queries filter to `kind = 'in_person'`, and the online leaderboard uses the same queries with `kind = 'online'`, so the two never mix.

### RLS
- `online_tables`, `online_seats`, `online_hands`, `online_actions`: members can **read**. No writes from the API; only the Edge Function writes.
- `online_chat`: members can **read**; writes only through `send_chat` (`security definer`), which sets the sender to your player.
- `online_hand_secrets`: RLS on, no policies.
- `my_hole_cards(hand_id)`: `security definer`, returns `hole_cards ->> (my player id)` only.
- **Must-have test:** signed in as player A, try to read B's cards through every route (table select, Realtime, `my_hole_cards` with another hand) and confirm nothing comes back.

---

## 6. Poker rules (v1)

- **No-Limit Hold'em**, 2–9 players. No rake.
- **Button** moves one seat left each hand. **Heads-up:** button posts the small blind and acts first preflop, last after.
- **Blinds:** SB and BB posted automatically. A player sitting out doesn't post and isn't dealt in. (No missed-blind penalties; fine among friends.)
- **Seating:** up to 9. Seat order is the order around the table, not fixed seat numbers. A new player is inserted **directly to the right of the button** and dealt in from the next hand, so they pay the blinds as soon as they reach them and can't skip them. The first players at an empty table sit in join order.
- **Min raise** = size of the last full bet/raise. An **all-in for less** than a full raise doesn't reopen betting for players who've already acted.
- **Side pots** when someone is all-in for less; each pot awarded separately.
- **Split pots:** split evenly; odd chip(s) go to the first winner left of the button.
- **Showdown:** all remaining hands shown automatically (no mucking in v1).
- **Everyone all-in:** remaining board dealt out with a short pause between streets.
- Cards written as `"As"`, `"Td"`, `"7c"`.

---

## 7. Edge cases to handle

- Double-tap / two phones acting at once → version check, second one rejected.
- Laptop sleeps, phone locks or signal drops mid-hand → 60s disconnect grace on their turn, then check/fold and sit out. On reopening, the app reloads state and cards.
- Leaving mid-hand → fold, then cash out at end of hand.
- Host leaves → any member can End session (keeps it simple; the confirmation says who's still seated).
- Top-up while in a hand → queued until the hand ends.
- Only one player left with chips → no new hand; the table waits.
- Someone is busted (stack 0) → prompted to top up or leave; treated as sitting out until they do.
- In-person game and online session live together → separate `kind`, separate screens.
- App updated mid-session (PWA autoUpdate) → state lives on the server, the app just reloads it.

---

## 8. Build phases

### Phase O0 — Engine (no UI)
- [x] Cards, shuffle, hand evaluator with tests (every category, kickers, wheel straight A-2-3-4-5, board plays, split pots)
- [x] Betting engine: blinds, actions, min raise, all-in rules, side pots, showdown, heads-up rules
- [x] Random-game test: thousands of hands with random legal actions; chips always conserved, no negative stacks, hand always ends

### Phase O1 — Server
Done on dev (2nd Dec); prod not yet.
- [x] Migration: tables, RLS, `my_hole_cards`, `games.kind` and new `one_live_game` (`20261202190000_online_poker.sql`)
- [x] Edge Function `poker`: create table, sit, act, tick, top up, sit out, leave, end session
- [x] Privacy test: no route lets a member see another player's hole cards or the deck (`scripts/poker-privacy-check.ts`, passing on dev: tables, Realtime, `my_hole_cards`, load/save, non-members)

How it's built, and where it differs from section 5:
- **`table.ts`** (pure, Vitest): seats, button, sitting out, top-ups, clocks, hand-to-hand. `store.ts` maps it to rows. The Edge Function is a thin shell: load → `apply()` → save.
- **One version per table** (`online_tables.version`), not per hand. `poker_load` reads everything in one snapshot; `poker_save` writes only what changed in one transaction, and fails if the version moved. The function retries; an `act` carries the hand number and log length it was made against, so a retry can't land on a different turn.
- **Heartbeats go to `online_presence`**, not `online_seats`, so they don't push a Realtime update to everyone every 10s. `poker_heartbeat()` returns the server time for clock correction.
- **`online_hand_secrets.hand`** holds the whole hand (deck, hole cards, clock) as one JSON value instead of `deck` + `hole_cards`.
- **Seats are kept after leaving** (status `left`) with `bought_in` / `cashed_out`, which gives the casual results list and maps onto buy-ins / final stacks for real mode.
- **Nobody in a hand is cashed out until it ends**, even after folding: an uncalled bet can still come back to them (found by the random-session test).
- **Real mode was refused** by the function until Phase O3.

### Phase O2 — Casual mode table (laptop)
- [x] Lobby + Create table, buy-in slider + typed amount, laptop table screen, action bar with raise slider, keyboard shortcuts, Realtime updates
- [x] Turn clock, time bank, heartbeat + disconnect grace, the three sounds, mute, tab title flash

Built 2nd Dec and tried on dev against a scripted player. Notes:
- The table is a fixed 1280×800 "Lounge" stage scaled to the window (`src/pages/OnlineTable.tsx`); drawing helpers are in `src/lib/tableView.ts` (tested).
- Sounds are made with Web Audio, so there are no files to ship (`src/lib/sounds.ts`). Mute is remembered per device.
- The public hand state includes `legal` (what the player to act may do), so the app never works out the raise rules itself.
- The pot pill sits under the board, so bets from the top seats have room above it; your own bet sits to the right of your cards.
- Real mode stays off until Phase O3: the lobby only opens casual tables.
- [ ] Play-test with the crew on laptops in casual mode before any money is involved

### Phase O2.5 — Make it feel like a game
The first play-test felt laggy, hard to follow and lifeless: the table showed the server's latest state rather than telling the story of the hand.
- [x] Your action shows the instant you click (the server confirms in the background; refused actions roll back with a message)
- [x] Last-action bubbles on every plate ("Check", "Raise to 80"), a glow and a clock ring round whoever's turn it is, the action bar slides in on your turn
- [x] Dealing animation, bets sliding out and sweeping into the pot, board cards flipped one street at a time, showdown flips, the winning five cards lift, the pot flies to the winner and stacks count up
- [x] All-in run-outs revealed one street at a time; the server waits longer before the next hand after a showdown (+2.5s) and per run-out street (+1.8s)
- [x] Real card and chip recordings (Kenney "Casino Audio", CC0, in `public/sounds`): bets/calls/raises, folds, checks, the sweep into the pot, your win, 10s left, button presses. Dealing, board cards and your turn are silent (tried and disliked)
- [x] Demo table at `/online/demo` (dev only): the real rules in the browser against bots, with no server, for tuning the feel
- [x] Played on the demo table and tuned (3rd Dec)
- [x] Deployed the updated `poker` function (the longer pauses) (2nd Dec)
- [ ] Play-test with the crew

How: `src/lib/tableStory.ts` turns each hand into beats (deal, each action, sweep, board, showdown, payout) and rebuilds the table after any number of them; `useStory` plays them with a pause after each (`beatDuration`). The story only grows, so live updates carry on from wherever the table had got to. Animations use Motion.

### Phase O3 — Real money
- [x] `games.kind`, link to `games` / `buy_ins` / `finish_game`, settle screen at End session, History shows online sessions with an "Online" label (built 2nd Dec, `20261202230000_online_real_money.sql`)
- [x] In person / Online switch on the Leaderboard tab: all-time, monthly, badges and awards for online games
- [ ] Push the migration to dev, deploy `poker`, regenerate types, rerun the privacy check, and play a real-mode session end to end
- [ ] Decide on the legal question in §9 before playing for real money
- [ ] **Who can end a session (open, noted 2nd Dec).** Right now anyone, even a watcher, can press End session (one "End the session?" dialog). In real mode that's when everyone is settled, so a mate pressing it by accident ends the night early. Left as is for now. Options when we come back to it:
  - Only the host (who opened the table) or the admin phone can end it, and it also ends on its own once everyone has left
  - Host or admin only, no automatic end
  - No End session button: it ends and settles when the last player leaves
  - Anyone, but make it deliberate (e.g. type END to confirm)

How it's built:
- **Creating a real table** goes through `poker_create`, which inserts the `games` row (`kind = 'online'`, £20 default buy-in) and the table in one transaction.
- **Money is written as it happens**, inside `poker_save`'s transaction: `toSave()` in `store.ts` adds `p_money` for real tables. Any rise in a seat's `bought_in` (sitting down, re-sitting, topping up) is a `buy_ins` row recorded by that player; a seat that's `left` sets `final_stack_pence` to what it cashed out (null while seated).
- **End session** works out the transfers with the same `settle()` as game night (moved to `supabase/functions/_shared/settle.ts`) and calls `finish_game` in the same save. If it ever refused, nothing is saved and the table stays open.
- The end-of-session results link to the game's page (`/history/:id`) for **Who pays whom** and **Copy**.
- **A session where no hand was dealt is cancelled**, not settled (`20261202233000_online_cancel_empty_sessions.sql`): someone sitting down alone and pressing End session leaves nothing in History or on the leaderboard.
- The lobby asks **Real money / Casual** (real is the default).
- **Leaderboard:** the In person / Online switch only appears once an online game has finished, so it adds no clutter until then. Online all-time standings are worked out in the app with `standings()` (in person still uses the `leaderboard` view), and use the same regulars list.

### Phase O4 — Phone layout + polish
- [ ] Portrait phone layout for the table
- [ ] Hand history (last few hands), pre-action buttons, card/chip animations

---

## 9. Risks

- **Legal (real mode).** In the UK, private-gaming exemptions cover games in someone's home, not online ones. Real-money online poker between friends may count as regulated remote gambling. This isn't legal advice: decide on it before switching real mode on.
- **Fairness bugs cost real money.** That's why the engine comes first with heavy tests, and casual mode ships before real mode.
- **Free-tier pause.** The keep-alive only pings prod, which is why dev paused on 2nd Dec. Expect to resume dev before each build session.

---

## 10. Decisions made (2nd Dec)

1. **Leaderboard:** online games get their own leaderboard, the same as the home-game one (all-time, monthly, badges, awards). They never count towards the in-person leaderboard.
2. **Casual mode:** no leaderboard and nothing saved. It'll rarely be used.
3. **Seats:** 9 max, but only seated players are drawn. Newcomers sit to the right of the button.
4. **Default stakes:** 10p/20p blinds, £15–£30 buy-in, slider defaults to £20, or type an amount.
5. **Laptop first:** the table is designed for laptops with keyboard shortcuts; a simpler phone layout comes in Phase O4.
6. **Timer:** 30s turn clock, 60s time bank per player per session (kicks in automatically, doesn't refill), 60s grace if disconnected, then check/fold.
7. **Sounds:** your turn, 10s left, you win a pot. Mute toggle and tab title flash.
8. **Game profiles (later):** v1 ships one built-in profile. Saved presets come later. Only ever **one table at a time**.
9. **Table design:** D3 "Lounge" (section 3). Players will be able to pick table themes (felt, rail, card backs), saved per device.
10. **Sitting out:** "Sit out next hand" and "Sit out next big blind" both exist; coming back always means posting the big blind.

## 11. Out of scope (for now)
- Tournaments / Sit & Go
- Other variants (Omaha etc.)
- Multiple tables at once (not wanted: one table at a time is a permanent rule)

### Later: game profiles
v1 ships one built-in profile: **Standard** (10p/20p, £15–£30, £20 default buy-in, 30s turns, 60s time bank). Later, a `table_profiles` table (name, blinds, buy-in range, default buy-in, turn seconds, time bank) lets you choose a profile when creating a table, e.g. "Low stakes" or "High roller", probably editable by the admin. Every setting is already stored on `online_tables` rather than hard-coded, so adding this later only means adding the profile picker, not reworking the engine.
- Run it twice, straddles, missed-blind rules
