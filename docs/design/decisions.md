# Design Decisions Log

An append-only record of design decisions, newest first. Lightweight ADR: what
we decided, and why. When you make a real design call — a new component, a token
change, a deliberate deviation — add an entry. Don't relitigate settled ones;
supersede with a new dated entry if something genuinely changes.

Format: `## YYYY-MM-DD — Title` · **Decision** · **Why** · (optional) **Notes**.

---

## 2026-10-15 — The Fated explainer, the public knot menu, and season theming by enigma

**Decision.** Three public surfaces for a playerbase that meets permadeath,
draws, binds, knots and ascension all at once. `/fated/` walks one life from
the first draw to the eleventh prayer in the loom's register (threads, knots,
woven, loose, drawn taut — no genre vocabulary), one `.ac-panel` per stage,
each ending in the in-game help topic it mirrors. `/fated/knots/` is the
loom's whole menu — one panel per family, tiers ascending with a `tighter`
pill and the rule as the row meta, the weight as an accent pill — and marks
the viewer's own living thread's tied knots (`.ac-row--tied`, ok wash, no
strike-through: tied is a state, not a completion). The rarity → burden scale
is one shared partial (`partials/burden_table.html`) that the explainer, the
knot menu and the Loom panel all carry, so the question "what would this
bind weigh" is answered wherever a thread is shown. Theming keys on
`Season.is_fated` (`enigma_id = 2`): the footer season strip gains the
enigma's name as a link to `/fated/`, the current-season page a Fated panel,
and the Help dropdown a "The Fated" entry.

**Why.** The help entries are canonical but scattered across five topics;
the explainer is the reading order. The tying prompt is the one decision a
life cannot undo, so the menu must be readable before the thread is spun.
Theming stays light — a name, a link, a panel — because the enigma's own
flavor strings are game-owned copy, and the site should point at the game's
words rather than rewrite them.

## 2026-10-15 — Tension: the web reads the loom, never prices it (Fated season 16)

**Decision.** Tension (ishar-mud#1800, the Fated challenge layer) gets one
domain app, `apps/fated`, holding the two game-owned tables the site had
not modeled (`tension_modifiers` — the knot menu — and
`account_fated_skills` — the bound pool) and the arithmetic mirrored from
`dbase/tension.c` (`apps/fated/tension.py`: integer tenths, rarity → burden
2/3/5/10/15, passives per bound tier, net = (knots − burden) floored at 0,
`bank(T) = f(10) × (100 + 20T) / 100`). The web **never writes** these
tables and **never substitutes its own net Tension for the game's**:
`players.tension_locked` is the number every surface shows; the mirrored
math exists only for breakdowns (the knot weight, the live loom burden,
what an ascension would bank). Four surfaces share two partials:

- **Player profile** (Fated character, Fated season): a *Tension* panel —
  the `score` line as tiles (Tension · N of 10 · banks on ascension), the
  tied knots as `.ac-rows` with their rules and weights, three copy states
  (between lives / the loom is asking for knots / at the summit) — and a
  *Loom* panel.
- **The Loom** (profile + portal): woven / loose / best / lifetime-best
  tiles, then the bound threads as `.ac-rows` with rarity, bound level or
  tier, and burden; a severed thread stays listed, struck through, weighing
  nothing. The hint sentence carries the one rule players most need:
  loose essence is never at risk.
- **Leaderboards** `/leaders/tension/` and `/leaders/tension/lifetime/`:
  accounts (not characters — Tension is account standing) by
  `season_max_tension` / `max_tension`, woven essence then name as
  tie-breaks, zero rows excluded; a `.ac-filter` chip nav joins the three
  boards. The hero says in one sentence that only a completed climb
  counts, so a thread parked at the summit is not surprised by its absence.
- **Achievements** `/achievements/`: the catalog the game's `achievement`
  command renders, grouped category → sub-category (`parent_category` is
  the sub-category despite its name), hidden rows omitted entirely until
  the viewer has earned them, rewards as pills (points amber, essence ok,
  title info, item warn; both sex forms of a title when they differ). Wired
  into the Portal dropdown, a portal card and the sitemap.

Visibility is one rule everywhere: a Fated character in a Fated season
(`seasons.enigma_id = 2`, `player_common.class_id = 17`); outside that the
panels do not exist, because the season columns read as zeros. The lifetime
best alone survives as a hero pill on the portal.

**Why.** Account-level Tension state belongs to the account, character-level
to the life; a single app with one context module (`apps/fated/context.py`)
keeps the profile and the portal reading the same numbers from the same
code. Excluding zero rows and ranking accounts rather than characters makes
the board say what the game means by rank. Recomputing net Tension on the
web would drift the moment a weight is retuned — so the site shows the lock
and explains it, in the loom's own words (threads, knots, woven, loose,
drawn taut); no genre vocabulary reaches a player.

**Notes.** `.ac-tile__of` is new: a dim denominator inside a tile's number
("3 of 10"). The epic (ishar-web#113) was written against
`accounts.season_tension` / `season_tension_remorts`; those columns no
longer exist and the ranking it proposed (hardcore remorts as tie-break) is
superseded by woven essence. Help pages need no mirror: `/help/Tension`,
`Knots`, `Ascension`, `Woven` (and the `Loose`, `Burden`, `Ascend`, `Knot`
aliases) serve the game's `helptab` verbatim through the existing live
mount; the panels link to them.

## 2026-10-15 — HUD: Tension lives inside the Season overlay, with a topbar pill

**Decision.** The `tension` block of `Char.Season` (GMCP 11.12.0; present
only for Fated viewers) renders as the first section of the Season overlay
— tiles (Tension · remorts of summit), the tied knots with rules and tenths
weights, the loom burden thread by thread, the season line (woven / loose /
best / lifetime best) — not as a new overlay app. A `.v-tension` pill joins
`.v-season` in the topbar world strip (`T4 · 3/10`, or an orange `Knots?`
while `locked` is −1) and opens the same overlay. When the knots are untied
the section says the loom is asking for them instead of showing zeros.
Nothing is recomputed client-side; tenths render as one decimal.

**Why.** Tension is season standing, and the season pill is already the
door to season standing; a second app would split one story across two
windows and spend a micro-menu slot. The pill makes the live lock and the
climb legible at a glance — the two numbers a Fated player checks between
fights — without adding a bar or a strip to the ambient tier.

**Notes.** The topbar launchers carry `.overlay-opener`, which the
outside-click dismissal now exempts: a click on the season pill was
opening the overlay and the document handler was closing it in the same
event (pre-existing; found while verifying the Tension pill headless).
The demo feed (`/connect?demo=1`) now carries a Fated viewer with the
contract's sample block.

## 2026-07-31 — The topbar tells the same story at every width

**Decision.** Three rules for `#hud-topbar`:

1. **The world strip never disappears.** `.v-world` wraps instead of
   scrolling behind a hidden scrollbar, and below 768px it sheds only
   `.v-clock-date` (the long date) and `.v-sub` (the static race/class
   line) rather than being hidden wholesale. The hour, season, events and
   moons are play information and stay at every width.
2. **The session tab is always rendered**, including for a lone session
   (`.sess-tab--lone`, no close control — closing the only terminal is not
   a thing to offer). It, not `.v-identity`, owns the character's name.
3. **One connection dot.** With a tab always present, `#connection-status`
   is hidden while the focused session is connected (`#hud-topbar.conn-ok`)
   and returns for connecting/reconnecting/disconnected, where its text is
   the point.

**Why.** A player reported the topbar "looking out of date" in Chrome but
not Edge, and clicking the name chip doing nothing. Both were the topbar
lying about its own state. Hiding `.v-world` below a breakpoint meant a
snapped or zoomed desktop window silently lost the clock and the sky, so
two browsers on one machine disagreed about what the client *is* — the
worst kind of bug, because it reads as a stale deploy. And a name with a
green dot beside a `+` is a control by every visual convention the site
uses; rendering it as inert text while the real control (the tab) waited
for a second session meant the multiplay feature had to be explained in
chat, twice, to the player who most wanted it.

**Notes.** The general rule: a responsive breakpoint may **reflow or
abbreviate** HUD state, but may not delete it — if information is worth a
row on a desktop it is worth a wrapped line on a phone. Dead `.v-res` /
`.v-stat` rules removed in passing.

## 2026-07-28 — Keys & commands: one registry, two surfaces, and a rule

**Decision.** Every key the web client binds and every `/` command it handles
is declared once, in a **key registry**, and rendered from there — never
described twice. Two halves, each owned by the layer that binds the keys:
`KEYS_TERMINAL` / `KEYS_CLIENT` in `connect.html` (terminal, sessions,
`@`-routing, client commands) and `keyHelp()` in `hud.js` (action bar, combat,
overlay apps — the overlay rows are *generated* from `OVERLAYS`, so an app's
hotkey cannot drift from its documentation). Two surfaces render it: the
**Keys & commands panel** (`#keys-pop`, opened from the gear menu, `F1`, or
`/keys`) and `/help`, which now prints the same rows instead of its own prose.

**The rule this exists to enforce:** *a binding that is not in the registry does
not ship.* Wiring a hotkey or a `/` command without a row makes it
undiscoverable — the panel is the only place a player can find one.

**Why.** The client had accumulated ~30 bindings — `Alt+1…0`, the `Ctrl`+letter
overlay family, `Alt+T/A/O`, `Alt+C`, `Alt+``, plus `@<name>`/`@<slot>`/`@all`
cross-session routing — discoverable only by reading a wall of `/help` prose
that had already drifted from the code (the `@`-routing and several overlays
were surfaced nowhere else). A settings-menu panel is where a player looks; a
registry is the only thing that keeps it true.

**F1 opens it.** The client's hotkey families were full by construction
(`Ctrl`+letter opens overlays, `Alt`+letter/digit acts), and a reference you
can only reach by typing is the wrong shape. `F1` is the help reflex, collides
with neither family, and the browser default it shadows (a help site) is no
loss mid-fight.

**Custom keybinds: deferred, deliberately.** The panel is read-only. Remapping
means a persisted override layer, conflict detection against the browser's own
reserved chords, and a reset path — worth doing only if the fixed set actually
chafes. The registry is the precondition for it either way, so nothing here
blocks it later.

**Notes.** Rows carry `keys` (chords, rendered as `<kbd>` chips) or `cmd` (a
typed literal); a group marked `hud: true` renders a "needs the interface" note
while the HUD is off. Panel scrims itself with a `100vmax` box-shadow rather
than a backdrop node — outside clicks land on the document, which closes it.
**Verification:** `node --check` on both files, Django template compile,
headless Chromium at 1280px and 390px through the real registry + render path
(the panel builds from `IsharHUD.keyHelp()` as shipped), and the `/help`
rendering diffed by eye against the old prose. Live keypresses are the owner's
on-prod check.

## 2026-07-28 — Season overlay: engagement rewards claim in place

**Decision.** The Season overlay's milestone list gains claim affordances
(isharmud/ishar-web#180, server contract ishar-mud#1883): a reached-but-
unclaimed milestone renders `.season-ms-row.claimable` (warn-wash, `!`
marker) with a gold `.season-ms-claim` pill button that sends
`season claim <n>` through the standard `data-cmd` delegation; the
engagement header shows "Claim all (N)" (or a `1 to claim` pill when
singular). Buttons appear only when the feed's explicit `claimable` flag
says so — an older server that lacks the flag renders the old read-only
view, no misfires.

**Why.** Claiming binds renown and reward caches to the *connected*
character, which is exactly what the focused-session model already
expresses: the character whose HUD you're looking at is the one who
receives. A tap in the overlay is the phone path; the terminal command
stays canonical. The `data-cmd` route was chosen over a Django endpoint
because the claim must act on the live game session (the same reason the
Character overlay's Advance button works this way).

**Notes.** Overlay refresh after a claim is server-driven (the Char.Season
signature folds the claim-receipt count). Demo fixture carries two
claimable states for design review. Verified: `node --check`, headless
Chromium at 1400px/390px through the real render path; the command
round-trip against the live game is the owner's on-prod check.

## 2026-07-27 — Multiplay: sessions are a client-side concern; one HUD, N terminals

**Decision.** The web client hosts up to three simultaneous game sessions in
one page (isharmud/ishar-web#178). The architecture and the chrome it earned:

- **Per-session objects, one singleton HUD.** Each session owns a websocket,
  an xterm instance in its own `.term-host`, a GMCP latest-state cache, a chat
  ring, and its reconnect ladder. Exactly one session is *focused*: only its
  GMCP feed reaches `IsharHUD.onGmcp`, and a focus switch rebuilds the HUD by
  `reset()` + replaying the cache in login-burst order (`Char.Status` first so
  the per-character action bar re-syncs; cooldown/affect durations rebased by
  cache age). The alternative — factory-izing `hud.js`/`hud-map.js` into N
  instances — was rejected: ~35 hardcoded element ids, module state, document
  hotkeys, and a map canvas per copy, for no player-visible gain. **Background
  sessions never feed the HUD** — that invariant is what keeps map discovery,
  quest state, bar sync, and notifications uncontaminated.
- **All terminals share the main slot.** Blurred hosts hide via `visibility`,
  not `display`, so every terminal keeps real dimensions: one fit pass sizes
  all, NAWS stays honest per socket, and a switch is instant with no refit.
- **Session tabs live in the topbar** — existing chrome, not an over-terminal
  surface, so the 2026-07-19 "no persistent over-terminal chrome" rule is not
  implicated; with one session the strip renders nothing and the page is
  byte-for-byte the old one. Tabs carry status dot, name (immortal-account
  characters tinted `--ac-immortal`), unread count, and a danger-pulse bell
  (damage or tell while blurred). The "+" opens a character picker fed by
  `/connect/characters/`; enforcement stays in the game (`check_multiplay`),
  whose refusal prints in the new session's terminal.
- **Cross-send is browser-side routing** — the page owns every socket, so
  `@name/@slot/@all <cmd>`, mirror mode (`/mirror`, warn-orange armed input),
  and the peek mini input are all just "pick a session, run the normal
  pipeline against its `send`". A hard wall everywhere: a target at a
  password prompt is refused, and mirror disarms when the focused session
  enters one — secret keystrokes never fan out. A chip by the input always
  names the driven character.
- **The peek pane** (≥1200px, 2+ sessions, hidden with the HUD, never on
  phones) hosts the background session's own re-parented terminal under the
  main one with a mini input. It meets the tracked-objectives amendment's
  bar for near-terminal chrome: opt-in by having sessions, collapsible
  (persisted), bounded (~9 rows), desktop-only, and gone with `.hud-off`.
- **Hotkey: `Alt+C` cycles sessions** (`Shift` reverses), by `e.code` like
  `Alt+T/A/O`. Rejected: `Alt/Ctrl+digit` (action bar's), `Alt+Shift+digit`
  (Windows input-language toggle / AltGr collisions), direct-jump digits
  (three sessions max — cycle plus tap covers it).
- **Storage:** scrollback moves to `ishar.term.<slot>` (the 2026-07-15 entry's
  single-key assumption held only for one session per tab; legacy key
  migrates to slot 1), and `ishar.sessions` (sessionStorage) persists the
  roster + focus so a reload rebuilds and reconnects the whole set. Aliases,
  history, and settings stay device-shared; per-character state was already
  server-side (`web_hud_bar`).

**Why.** Immortals drive an admin character and a player character at once,
and the game already sanctions account multiplay (immortals bypass the check;
mortals get the season limit) — but the web had no story beyond blind browser
tabs, and the only sanctioned cross-character control anywhere is a Mudlet
trigger hack. The bridge made the client-side design nearly free: each
websocket re-auths itself (`webauth` per socket) and now auto-selects its
character, so N sessions need no new server surface — in line with the
"DB-mediated, no new sockets" bridge rule.

**Notes.** Verification: `node --check`, template compile, `manage.py check`,
and headless-Chromium sims of the real code paths (focus switch + replay,
badges, picker, @-routing, mirror, peek) at 1400px/390px; live multi-socket
play against the game is the owner's on-prod check. Server rough edges are
filed in ishar-mud, not fixed here: single `Account.sockd` pointer,
`is_account_busy()` blocking a second seasonal-menu, regen divided by
`num_online`, no per-account premium entitlement, and the char-select
automation's dependence on prompt copy.

## 2026-07-21 — HUD combat layer III: order-followers hotkey + skills that inherit the target

**Decision.** Two combat gaps in the `/connect` HUD close, and the "Alt = act"
family gains a member (isharmud/ishar-web web-connector-hotkey-issues):

- **Order followers → attack (`Alt+O`).** A summoner's reflex — pets open the
  fight — had no fast path; the only door was a per-occupant context menu.
  `Alt+O` (and a new **wolf-howl tile** in the `#hud-attack` cluster, between the
  attack tile and the ⚔ chip) sends `order followers kill <keyword>` at the
  current ⚔ target. The tile renders **only when a loyal follower is present**
  (`anyLoyalFollowerHere()`) and arms (accent, not danger — it reads apart from
  the attack tile beside it) once a ⚔ target gives the order a subject; with no
  target it's a no-op. It sends the **bare keyword, never the handle**: each
  follower resolves ordinals from its own spot in the room, so a viewer-relative
  `2.thug` could aim the wrong way for them (same rule as the occupant menu's
  "Order attack"). The tile is the phone path (Alt+O is desktop-only, and
  summoners drive from phones).
- **Skills inherit the ⚔/✚ target.** `abilityCommand` routed *spells* by
  `target_type` (offensive → hostile handle, defensive → beneficial) but sent
  skills bare, so a hotkeyed **backstab** fired at nothing. Skills now append the
  same target the same way — offensive skills take the ⚔ target, defensive the ✚
  — closing the gap the 2026-07-15 "route by target_type" decision named but only
  wired for spells. The tile/browser tooltip (`castHint`) now shows the target
  arrow for any offensive/defensive ability, not just spells.
- **Every skill goes through `action`.** Previously only multi-word skills used
  the `action` parser (a bare `shield slam` misparses as command+arg); single-
  word skills fired as a bare verb, which a same-named command could shadow.
  All skills now invoke as `action <name> [target]` — one uniform, unambiguous
  form, and the single place the target is appended.

**Why.** The data (`Room.Occupants`, `is_loyal_follower`, per-ability
`target_type`, `S.tgtHostile`/`tgtFriendly`) and the input family (`Alt = act`)
already existed; these are the missing wires, not new models. Consistency is the
fix: skills and spells are both "abilities with a target_type", so they route
identically, and ordering pets is an *act* on the ⚔ target, so it joins Alt+T/A.

**Notes.** Hotkey families unchanged: `Ctrl+letter` opens overlays; `Alt+letter/
digit` acts (bar slots, `Alt+``` paging, `T` cycle, `A` attack, now `O` order).
`Alt+O` matches on `e.code === "KeyO"` like the other combat letters (macOS
Alt+letter composes glyphs). **Verification:** `node --check` on `hud.js` and the
inline `connect.html` script; a logic harness asserted the exact commands
(`action backstab 1.thug`, `action backstab` with no target, `order followers
kill thug`, spells unchanged, passives → null); a self-contained `preview.html`
rendered the cluster's three states (order tile hidden / dim / armed) under
headless Chromium. Not run end-to-end (needs the game's websocket + shared DB);
the game's `action <skill> <target>` acceptance is the owner's on-prod check.

## 2026-07-21 — HUD action bar is per-character server state, not per-device

**Problem.** The action bar (favorite skills + pinned consumables in numbered
slots) lived only in `localStorage` (`ishar.slots`). That made it a property of
the *browser*: every character on a device shared one bar, and it never followed
a player between phone and desktop. Switching characters meant re-pinning.

**Decision.** The bar is **per-character** state, stored server-side and keyed on
the connected character — a mage and a warrior want different bars. A new
site-owned table `web_hud_bar` (`managed = True`, same shared-DB pattern as the
map fog-of-war and quest tracking) holds one JSON slot list per character.

- **Keyed on `players.id`, not the account.** The client knows only the
  character's GMCP name (`Char.Status.name`); the view resolves it to a
  `players` row **owned by the requesting account** (`HudBarView._player_id`).
  That resolution is the authorization boundary — an account can only read/write
  bars for its own characters — and yields the stable id the row keys on.
  `account_id` is denormalized for ownership scoping, mirroring the map/quest
  tables.
- **`localStorage` demotes to a write-through cache** (fast reconnect paint) and
  the **guest fallback** (unauthenticated players keep pure-local bars,
  unchanged). The server is the source of truth once signed in.
- **The stored blob is never trusted.** Slots are re-sanitized server-side on
  every save (`_sanitize_slots`, mirroring the client's `normalizeSlot`): skill
  keys capped, item objects rebuilt field-by-field, everything else → empty
  slot, list capped at `SLOT_MAX`.

**Migration (no one loses their bar).** The character in play when this ships
keeps the browser's existing bar: the first time a signed-in player loads a
character with no server row yet, the client seeds that row from `ishar.slots`
(guarded by a one-time `ishar.barMigrated` flag). Every *other* character starts
from its own (empty) server bar rather than inheriting this one — the flag stops
one character's bar from spraying onto all of them.

**Notes.** Saves debounce (600 ms) but flush on character switch (so an edit
saves under the right name) and on page hide, with `keepalive` on the POST so a
last-moment pin outlives the tab — the server can't fall behind the cache the
next load reads. Bar *edit-mode* state (`ishar.barUnlocked`, page) and icon
overrides stay device-local: they're UI/session state, not per-character prefs.
Endpoint `GET/POST /connect/hud/bar/` follows the map/quest `MapJSONMixin`
(login-gated JSON, 403 not redirect) + `X-CSRFToken` conventions.

## 2026-07-19 — "Play Now" is the site's first-class action (nav CTA + home flagship)

**Decision.** The web client is the best way to play Ishar, so playing is treated
as the site's primary action rather than one link among many.

- **Nav.** The navbar's "Connect" (a vague amber text link with a `globe` icon,
  indistinguishable from its neighbours and sharing the glyph with Wiki/World)
  becomes **"Play Now"** — a `play-fill` icon on the one amber-*filled* pill in
  the bar (`.nav-cta` in `style.css`). It reads as a button, not a link; on the
  collapsed phone menu it stays a distinct amber pill.
- **Home.** The play call-to-action, previously the *last* panel on the page
  (buried below news + lore), is promoted to the **flagship `.ac-hero`** at the
  top: `controller` badge, "Play Ishar in your browser", host/ports folded into
  the sub, and an `.ac-cta--accent` "Play Now" button. Page order is now
  **Play → The World (pitch) → Latest News**. News steps down from a hero to an
  `.ac-panel` (headline + byline + body + "Past News"), so the page has one
  unambiguous hero.
- **Full-width hero CTA on phones.** `.ac-hero__status:has(.ac-cta)` spans the
  full width once the hero wraps (≤575.98px), so the flagship action is a full
  tap target on the device the playerbase mostly uses. Pill-only hero statuses
  (deploy, feedback) are unaffected.

**Why.** The primary conversion action was the least prominent thing on the home
page, and "Connect" is jargon a first-time visitor has to decode. Amber is
reserved for brand/focus/**primary actions** (tokens.md) — a single filled play
button is exactly that use, not accent overuse. Green-field: optimise for the
best design, don't preserve the buried layout.

**Notes.** `.nav-cta` uses the `.ac-cta--accent` amber gradient + `#231005` ink
for consistency with the home CTA. Every real "go play" control now uses
`play-fill` + "Play Now"; `controller` stays the decorative game badge.

## 2026-07-19 — HUD combat layer II: target cycling + the attack/assist cluster (Alt = act)

**Decision.** The ⚔ default target graduates from a context-menu toggle to a
first-class combat control, and attack becomes one press. Three pieces
(isharmud/ishar-web#153):

- **Cycling.** `Alt+T` (Shift reverses) — and `Tab` on an *empty* input line,
  the MUD tab-targeting reflex; completion keeps Tab once a word precedes the
  caret, so the two never collide. The cycle order is the Room panel's own:
  hostiles and anyone `fighting_you` first, then neutrals, feed (= parser)
  order within a tier, wrap-around. It never lands on players, shopkeepers,
  followers, or friendly-hinted occupants — those stay context-menu-only
  deliberate acts (the misclick-safety rule from combat layer I). Neutrals
  ARE included: killable neutral mobs are the normal grind, and a
  hostiles-only cycle would be useless most nights.
- **The attack/assist cluster** (`#hud-attack`) heads the action row: a
  `.skill`-chrome tile (crossed swords, key badge "A") plus the `.atk-tgt`
  target chip. `Alt+A` / tap resolves at press time: target set →
  `kill <handle>` (the server-computed round-trippable handle, never a name);
  no target → bare `assist`, which the game resolves to whoever is fighting
  you or your group. "No target" is thus the *join-the-fight* path — the
  client never auto-picks a victim. Armed state = danger accent on tile +
  chip; chip tap cycles, its `✕` clears, and the structured tooltip previews
  the exact command (`kill 1.thug` / "join your group's fight").
- **Surfacing.** The chip is the phone's target readout (vitals `.v-targets`
  chips are desktop-only); the vitals ⚔ chip becomes a button that also
  cycles; the targeted Room row gets an `.is-tgt` wash; `/help` documents the
  keys. The cluster hides until connected — no dead furniture on the login
  screen.

**Why.** Melee had no HUD fast path for the game's most common action (three
taps through a menu), and nothing surfaced `assist` at all. The pieces —
handles, `S.tgtHostile`, target-aware casting — already existed; this is the
missing input layer, not a new data model.

**Notes.** Hotkey families are now: `Ctrl+letter` opens overlays,
`Alt+letter/digit` **acts** (bar slots, `Alt+``` paging, now T/A). Combat keys
match on `e.code` (`KeyT`/`KeyA`) — macOS Alt+letter composes characters and
Shift changes case, so `e.key` is unreliable there. `Ctrl+T` was never an
option (browser-reserved, uninterceptable). Stale-handle safety is unchanged:
`applyOccupants` drops a dead/absent target, and the server re-validates every
command. Verified end-to-end in the demo harness: simulated Alt+T/Alt+A and
empty-input Tab produced `kill 1.thug` → `kill 1.bandit` → `assist` through
the real keydown → `sendCmd` path, plus desktop/phone screenshots.

## 2026-07-19 — Quest Log overlay app + the tracked-objectives surface (a scoped tier-model amendment)

**Decision.** The Quest Log ships as the seventh overlay app — **Ctrl+Q**,
`journal-bookmark` icon, the tier-3 slot the extension-model ADR reserved for
it by name. Its data model mirrors the map's split: GMCP `Char.Quests`
carries per-player dynamic state (status, step progress, mystify-safe labels),
while the static catalog — descriptions, intros, step labels, reward names —
is served once over HTTP (`/connect/quests/catalog/`, ETagged) and joined
client-side on quest id. Search covers name + objectives + description +
intro + rewards, a superset of the in-game `quest log <term>`. Chips:
**Active (default) / Completed / All**; a repeatable with `completions>0`
presents as *Available again (completed N×)*, never a bare "Not Started".

**Tracking is account state, not localStorage.** Pinned quests (`QuestTrack`
table, `/connect/quests/tracked|track/`, capped at 8 server-side) follow the
player between phone and desktop — the same reasoning as map fog-of-war.
Guests degrade to localStorage. Tracked rows pin to the top of the log in
pin order.

**The tracked-objectives surface — a scoped amendment to the tier model.**
The extension-model ADR closed tier 1 and said "nothing inside an overlay may
be required mid-combat". Quest objectives are the case that genuinely sits
between: progress updates land *while fighting* ("3/5 marsh trolls"), and a
hotkey round-trip to read a counter is worse than a glance. The owner's call:
**exactly one** persistent over-terminal surface is sanctioned —
`#quest-tracker`, top-right over the terminal, WoW-style. Its constraints are
the contract that keeps tier 1 closed in spirit:

- **Opt-in only** — it renders nothing unless the player tracked a quest.
- **Bounded** — cap 8 tracked quests, enforced server-side.
- **Collapsible to a pill** (count + ready-count), persisted; **phones start
  collapsed** so the terminal keeps its width.
- **Read-only and focus-inert** — one collapse button, no inputs, never
  steals focus from the command line.
- **Hidden with the HUD** (`.hud-off`), and gone entirely when nothing
  qualifies. No motion; nothing here animates, so reduced-motion is moot.

This is not a precedent for tier-1 additions: any future over-terminal
surface still needs its own ADR arguing these same five constraints.

**Map pins.** `Room.QuestMarkers` draws a gold **"!"** badge (giver with
startable quests) / teal **"?"** (ready turn-in) at the room's top-right
corner, beside the group-pip/death-skull overlay family. The server filters
*whether* a pin exists (per-viewer quest gates, ready-only turn-ins — the
mystify spoiler guard); fog-of-war filters *where* it draws. Pin details ride
the room tooltip. The feed's `nearby` count is carried for a future
"quests nearby" affordance.

**Ctrl+Q caveat, recorded.** Ctrl+Q quits the browser on Linux Firefox (and
some minimal WMs). Accepted as the same class of shadow as Ctrl+P/Ctrl+S:
the letter is the mnemonic players expect, the HUD can't intercept it there
(browser-reserved), and every other platform is fine. `Q` was otherwise free.

**Why.** The quest log was the biggest remaining information surface the HUD
couldn't show; the extension model explicitly anticipated it. The
static/dynamic split keeps the GMCP feed small enough to re-send on every
progress tick (which is what makes the tracker live), and the catalog join
makes web search strictly better than the text command instead of merely
matching it.

**Notes.** Endpoints verified against a local MariaDB carrying the real game
schema + seed data (112 quests; mystify/source/return redaction asserted;
track cap 200/404/400/409 paths exercised). Panel + tracker + pins
demo-rendered in headless Chromium at desktop and 375px widths. Not exercised
against a live GMCP session — the owner's on-prod check. Game-side contract:
`ishar-mud docs/gmcp_feeds.md` (Char.Quests / Room.QuestMarkers). Relates to
ishar-web#150, IsharMud/ishar-mud#1836.

---

## 2026-07-19 — HUD overlay hotkeys: a mnemonic pass (Skills→S, Who→F "finger")

**Status.** Supersedes the hotkey letters set in the overlay-migration ADR
(2026-07-19, below). The overlay *set* is unchanged; only two letters move.

**Decision.** Overlay hotkeys should read as **the first letter of the name the
player sees**, falling back to a defensible handle only when that letter is
un-usable. Two changes bring the set in line:

- **Abilities: Ctrl+B → Ctrl+S.** The dock labels it **"Skills"**; `S` matches it,
  `B` ("a**B**ilities") pointed at nothing. `S` shadows the browser's Save-page —
  harmless in a HUD, and only while the overlay is available.
- **Who: Ctrl+U → Ctrl+F.** `F` for **`finger`**, the old Unix/MUD alias for the
  who-list — a first-class mnemonic for a greybeard playerbase; `U` was a leftover.

The rest hold: **Bags = I** (the near-universal "inventory" reflex), **Character =
K** (its /k/ sound — `C` is Copy, sacred in a terminal), **Professions = P**,
**Map = M**. The final set: **I / K / S / F / P / M**.

**The reserved wall** (why the obvious letters are unavailable): `C V X A` are
clipboard + line-editing in the terminal, `L` clears it, `W T N` are browser
tab/window and JS can't even veto them, `1–0` are the action bar. So `Who`
can't be `W`, `Character` can't be `C`, `Abilities` can't be `A` — each routes
around the wall.

**Why `F` for Who is cheap despite Ctrl+F = Find.** The scrollback search (the
find players actually use) is **Ctrl+Shift+F**, a distinct chord left untouched;
native browser find-in-page can't read the `<canvas>` terminal anyway; and the
key is only swallowed while a who-list exists (the same availability gate that
lets Ctrl+P shadow Print). Residual cost, acknowledged: find-in-page over the DOM
panels (chat) is shadowed while Who is up.

**Notes.** `OVERLAYS` hotkeys + the `#hud-micro` tooltips/aria updated;
`components.md` reflects `I/K/S/F`. The set is days old, so muscle memory is
barely formed — the cheapest time to correct a letter.

## 2026-07-19 — HUD Character overlay: merge worn gear + stats into one two-pane app (reject the WoW paperdoll)

**Status.** Supersedes the Gear/Character split from the 2026-07-19 overlay
migration (below): the two adjacent overlays become one. Prompted by "did we
consider a WoW-style paperdoll — equipment on a doll, stats beside it?"

**Decision.** **Equipment and Character collapse into a single Character overlay**
(`train`, Ctrl+K, person icon): worn gear in a "Worn" column, the stat sheet in a
"Stats" column. `#panel-train` holds two fill targets — `#char-gear`
(`renderEquipment`) and `#char-stats` (`renderTrain`) — laid out by `.char-cols`:
two columns with a divider on desktop (the overlay widens to 720px via
`#hud-overlay[data-app="train"]`, the Map's precedent), **stacked** in the phone
sheet. Available when *either* feed (`Char.Equipment` / `Char.Train`+`Char.Status`)
has data. The separate **Gear overlay, its shield launcher, and the Ctrl+G hotkey
are removed**; the phone dock loses its "Gear" button (the "Char" button carries
both now).

**Rejected — the spatial paperdoll** (equipment slots arranged around a
silhouette). It's a desktop-MMO affordance whose supporting conditions don't
exist here:
- **No avatar to frame.** WoW's doll centers a 3D model you want to look at; a
  text MUD has none. The silhouette would be empty chrome.
- **It hardcodes a game-owned enum.** A spatial layout needs `location → (x,y)`;
  the wear-slot vocabulary is the C engine's (`managed = False` contract). A doll
  duplicates it in JS and breaks silently when the game adds/renames a slot. The
  list renders any `location` string with zero coupling — so gear stays in the
  game's **wear-slot feed order** (head→feet); the list already reads like a
  paperdoll without a client-side slot map.
- **It dies at 390px.** The doll's signature is a wide two-sided layout; on a
  phone it collapses to a stack — i.e. back to lists — in a HUD whose whole thesis
  is phone-first.
- **A slot icon is less expressive than the row.** `.item-row` already carries a
  colour-coded condition dot, ×count folding, an inline-expandable worn container,
  a lock/closed glyph, and a ⋯ menu. A doll slot would need popovers to match —
  two taps each on touch.

**Why.** The good idea inside WoW's character pane isn't the doll, it's the
**adjacency** — gear beside the stats it drives (a MUD character's worn gear *is*
most of the stat block; the demo's `Str 18 (+2)` bonus is gear/affects). One
"character screen" beats two hotkey trips (Ctrl+G, look, close, Ctrl+K). Keeping
each half as its own renderer means the merge composes existing parts and adds no
game coupling. Cost, acknowledged: it spends the Gear/Character hotkey separation
and renders both feeds per open — judged worth it for one coherent surface.

**Notes.** `.char-cols` uses `grid-template-columns: minmax(0, 1fr)` (not `1fr`)
so a long gear name ellipsises instead of forcing the panel wider than the phone
sheet — a real overflow bug the visual pass caught and fixed. `renderEquipment`
now fills `#char-gear`, `renderTrain` fills `#char-stats`; the `equipment` key
leaves `PANELS`/`PANEL_HOME`/`OVERLAYS`. Verified against the real `hud.js`/
`hud.css` under headless Chromium — desktop two-column overlay and a true 390px
phone sheet (all stat values in-bounds, gear names ellipsis, no horizontal
overflow). Not exercised against a live GMCP session — the owner's on-prod check.
`components.md` updated.

## 2026-07-19 — HUD XP strip refinement: 5px violet hairline + side caption (supersedes the gold pill)

**Status.** Refines the XP strip shipped in slice 3 (#145). The original
treatment — a 16px full-width pill, `--hud-gold` (`#cdcd00`) fill at .5, with the
`XP — 62% to level 46` label baked *inside* the bar — read as a UI band, not an
ambient element: too tall (taller than the group HP bars) and the saturated
caution-yellow pulled the eye harder than progress-to-level deserves.

**Decision.** The strip becomes a genuine **hairline**: a 5px `.xp-track` that
grows with the terminal, its caption moved **beside** the bar (`XP 62% · to L46`,
the % tinted). The label-inside-the-bar was what forced the height; moving it out
lets the bar be a true 5px line. The fill adopts a new **`--hud-xp: #9a86e0`**
violet — the one hue used nowhere else in the HUD, so it reads unambiguously as
XP without competing with the amber accent (interactive), the green vitals /
terminal text, the red danger, or the blue info. `--hud-gold` stays for currency
/ shop / pinned marks (its meaning narrows from "XP / currency" to "currency").
Rejected: keeping gold but quieter (still reads as caution-yellow); the brand
amber (`--ac-accent` is *the* interactive color — muddies it on a passive bar).

**Why.** An ambient element earns permanent space by being glanceable and then
getting out of the way. A hairline in a hue that means only "XP" does both; a
tall yellow block does neither.

**Notes.** Markup gains a `.xp-track` wrapper (`#hud-xpstrip` is now a flex row);
`renderXp` rebuilds the caption via `el()`/`fill()` (no `innerHTML`) to tint the
%. Tokens/components updated (`tokens.md`, `components.md`). Verified against the
real `hud.js`/`hud.css` under headless Chromium at desktop and a true 390px phone
— the caption stays legible and the bar recedes.

## 2026-07-19 — HUD Group density: Full / Compact presets (the last re-tiering slice)

**Status.** Sixth and final slice of the re-tiering (#141, "group density
presets"). With this the issue is complete — every acceptance criterion has
shipped across #143 (affects), #144 (overlay migration), #145 (XP strip), #146
(Bags + item pinning), #147 (chat filter), and this.

**Decision.** The Group panel (`renderGroup`) gains two opinionated density
presets a header toggle (`.grp-dens`, a `panel-h-btn` in the panel actions)
flips between — **not** a field-picker. Persisted (`ishar.groupDensity`).

- **Full** (default, small groups) is the existing row: name · % · chips
  (tank / threat / fighting / position / away) · HP/MP/MV triple, in feed order.
- **Compact** (big groups) is one scannable line per member —
  **name · triage-tinted HP bar · % · one status marker · range** (`.grp-cmp`,
  `groupRowCompact`). It drops the explicit `⋯` (the whole row stays a tap
  target via `data-menu`) and the MP/MV bars, so a full raid fits; the list caps
  at `44vh` and scrolls in-column (`#hud-left-scroll .grp-cmp-list`) so a big
  group never shoves Here/Room off the side.
  - **Status marker** is a single chip, most-decision-relevant first: an
    incapacitating state (`stunned` / `fleeing` / `asleep`, from the game's
    `position`) outranks the persistent `tank` identity — which the row's
    left border and the sort already signal. Amber (`--hud-event`) for control
    states, red (`--hud-hostile`) for tank.
  - **Range** earns ink only when out of room (`away`); in-room is the quiet
    default a scan skips. (The exact where stays the full row's job.)
  - **Sort** floats the people a healer acts on to the top: ascending HP%, with
    the tank given a 20-point handicap so it rises too. Rows keep their
    **original feed index** in `data-gidx`, so the tap menu still resolves after
    the reorder. Compact-only; full keeps feed order (small, familiar groups).

Collapsibility is untouched — the toggle only appears when there's a group and
the panel is open.

**Why.** The re-tiering rule: *a panel earns permanent space only by doing what
the scrollback can't.* Full mode is right for a 3-person group where every
stat matters; it turns illegible for a raid. Rather than a field-picker (a
fiddly per-field menu nobody curates mid-fight), two presets let the player
pick the trade — full detail vs. a dense, sorted, scannable list — with one tap.
No new data: `Group.Update` already carries hp%, position, tank, and in-room.
Per-member arbitrary affects / enemy debuffs remain **out of scope** (not in the
feed; a future `isharmud/ishar-mud` GMCP addition renders on the party frame,
not a global list).

**Notes.** Discipline unchanged: `el()`/`textContent` (no `innerHTML`), tokens
only (`--hud-event`/`--hud-hostile`/`--ac-ok` for the triage tints, `--ac-accent`
for the active toggle), the status marker derived defensively from `position`
(so a `fleeing`/`stunned` token the game sends renders without a schema change,
and a token it never sends simply never shows). No template change (`#panel-group`
already existed); `hud.js`/`hud.css` force-added past the `static/` gitignore.
The demo group (`/connect?demo=1`) grew to 8 members + 2 allies covering
asleep/stunned/fleeing/away/low-HP so both presets are exercisable. Verified by
loading the real `hud.js`/`hud.css` + expanded `connect.html` markup under
headless Chromium: desktop 1400px (full and compact) and a **true 390px**
viewport (an iframe, to beat the headless 500px min-width clamp) — no horizontal
overflow, sort/markers/range correct, toggle round-trips. Screenshots at
`docs/design/hud-retiering/slice6-*.png`. Component catalog updated
(`components.md`).

## 2026-07-19 — HUD Chat: category filter + channel-targeted input (earns the pane vs. the terminal)

**Status.** Fifth slice of the re-tiering (#141, "chat filter/channel input").
Builds on the affects split (2026-07-18) and the overlay migration / XP strip /
Bags-overlay slices (2026-07-19). Only **group density presets** remain pending
from the issue.

**The real channel taxonomy (corrected).** `Comm.Channel` carries a `channel`
**label** — from ishar-mud `get_message_type_string`: **World, Bazaar, Recruit,
Say, Shout, Yell, Tell, Whisper, Group, System**, plus the staff channels
**Imm / Artisan / Eternal / God** — and a **fully-rendered `text` line**. The
global channels (`do_channel`) bake a `[World] ` prefix into the text; say/tell/
etc. are sentence-form (`Boric told you, "…"`). The old demo feed used
`gossip`/`auction`/`newbie` — none of which are real Ishar channels — so it was
**corrected** to the real labels/formats (the send verbs are `world`/`bazaar`/
`recruit`, not gossip/auction/newbie).

**Decision.** Chat stays the second persistent right-column pane (below Tracked
Spells; the dock sheet on phones) but earns that space with two things a raw
scrollback echo can't do:

- **A category filter over the log — `All / Public / Tells / Group`**, a
  single-select segmented control (`.chat-tabs`, `data-`less inline handlers).
  The many real labels fold into three buckets (`chatCat`): **Tells** = Tell +
  Whisper (Reply/Ask ride `MSG_TELL`), **Group** = the `Group` channel (gtell +
  death/level notices), **Public** = everything else (World/Bazaar/Recruit/Say/
  Shout/Yell/System/staff). Four **stable** segments (never reshuffle as new
  channels arrive) read cleanly at 390px; per-channel chips were rejected as too
  wide and jumpy. Persisted (`ishar.chatFilter`).
- **A channel-targeted input** — a `<select>` (**World** default · Bazaar ·
  Recruit · Say · Shout · Yell · Group) over a message field. Pick a channel,
  type, Enter: it routes `<verb> <text>` through `api.send` **without the verb**
  (Group → `gtell`). Persisted (`ishar.chatChannel`); the placeholder tracks the
  choice (`message #world…`). Sending reclaims focus from the main input so you
  can keep chatting.
- **Colour-coded, de-duplicated log.** The line keeps a channel **tag** tinted
  by category — Public `--ac-accent`, Tells `--hud-mm`, Group `--hud-group` — so
  a glance sorts even the All view; the redundant `[World] ` prefix the game
  bakes into `text` is stripped (the tag already conveys it).
- **Chat becomes a full persistent pane.** It gains a collapsible `panelHeader`
  like its siblings; the inner **`.chat-log`** is now the scroll container
  (`appendChat` pins to it), with the filter tabs above and the input below.

**Why.** The re-tiering rule: *a panel earns permanent space only by doing what
the scrollback can't.* Every channel already streams through the terminal, so a
chat pane that just re-prints it is dead weight. Filtering to **Tells** or
**Group** mid-fight (when World/Bazaar are noise) and firing a line at a channel
**without typing the verb** are the two things the terminal can't offer — so
those are exactly what the pane does. No game-side change: it all renders from
the `Comm.Channel` feed the game already sends.

**Notes.** Discipline unchanged: `el()`/`textContent` (no `innerHTML`), the send
verb allow-listed before it goes out, tokens only (category tints reuse
`--ac-accent`/`--hud-mm`/`--hud-group`), the message field at `16px` to dodge
iOS focus-zoom. No new tracked assets beyond the edited `hud.js`/`hud.css`
(force-added past the `static/` gitignore); no template change (the `#panel-chat`
node already existed). Verified by loading the real `hud.js`/`hud.css` + expanded
`connect.html` markup against `/connect?demo=1` under headless Chromium — desktop
(All, and Tells-filtered to a single row) and a true **390px** viewport (an
iframe, to beat the headless min-width clamp): `scrollWidth == innerWidth` (no
horizontal overflow), all four tabs and the channel input fit. Component catalog
updated (`components.md`).

## 2026-07-19 — HUD Bags overlay + item pinning: storage graduates to an overlay; the action bar pins consumables

**Status.** Fourth slice of the re-tiering (#141, "Inventory overlay + item
pinning"). Builds on the affects split (2026-07-18), the overlay migration and
the XP strip (2026-07-19). Still pending per that issue: the chat channel filter
and group density presets.

**Decision.** Two coupled moves — the shipping order the issue calls for, so
fast consumable access isn't lost when Inventory leaves the column.

- **Inventory → the Bags overlay** (`inventory`, title "Bags", **Ctrl+I**). The
  left-column Inventory panel becomes a micro-menu overlay app (the same
  `OVERLAYS` registry as Gear/Character/Abilities/Who), availability-gated on
  having storage (`bagsHaveContent`), rendering **bare** into `#hud-overlay-body`
  (desktop window) or the dock sheet (phones). The left column is now just the
  combat surfaces — Group · Here — above the pinned Room/rose.
- **Bags aggregates worn + carried.** It leads with **container cards**: worn
  packs/coffers (from `Char.Equipment`, tagged `worn: Back` / `worn: Held`) then
  carried containers (from `Char.Inventory`, tagged `carried`), each a header
  (its own open/close/get-all menu; worn ones offer Remove, not Drop) over its
  contents — or a *"locked — unlock to view contents"* note when closed/locked.
  Then a **Loose in inventory** section (the non-container carried items),
  Components, coins. So every place a thing can live is one surface.
- **A slot holds a skill OR an item.** `ishar.slots` generalizes from a
  skill-key string to *string-or-object*; an item slot is
  `{item, cmd, vnum, otype, name, icon}`. It fires its keyword command
  (`quaff potion.glowing`), shows a **live count** in the corner and **greys
  out** (`.off`) at zero — the count matched by **vnum** against
  `Char.Inventory` (+ open containers + worn gear, the same join the crafting
  marks use), the verb chosen by **type** at pin time (potion→quaff,
  scroll→recite, wand/staff→use, food→eat, drink→drink, tome→use, deck→draw),
  the glyph a **type→game-icons** map. Item slots carry a gold accent to read
  distinct from a skill.
- **Pin flow.** A consumable row (Bags, or a worn-container's contents) carries
  a `☆/★` chip and a "Pin to bar" menu entry — both toggle. Drag / tap-to-swap /
  hotkeys treat an item slot exactly like a skill slot; slot moves are now
  **index-based** (`swapSlots`) so an item — which has no skill-key identity —
  rearranges correctly.

**Why.** The re-tiering rule: *a panel earns permanent column space only by
doing what the scrollback can't.* Inventory is consulted on demand, not
monitored, so it fails that test and belongs behind a launcher — but a caster
mid-fight can't afford to open a window to down a heal potion. Generalizing the
action bar to pin items is what makes the overlay migration safe: the two ship
together. Pinning by **vnum** (stable item identity) rather than name keeps the
count live and the gray-out honest as stacks change; choosing the verb/glyph by
**type** means a pin is one tap, not a form.

**Notes.** Discipline unchanged: `el()`/`textContent` (no `innerHTML`), every
action a `data-*`/command, tokens only (item slots + provenance tags reuse
`--hud-gold`/`--hud-event`), motion gated, coarse-pointer bumps on the new pin
chip + bag header. Existing skill pins survive the format change
(`normalizeSlot` on load; the old `ishar.favs` migration is untouched). No new
tracked assets beyond the edited `hud.js`/`hud.css` (force-added past the
`static/` gitignore) and the `connect.html` markup (panel re-homed to the
overlay body, a Bags micro button, the dock "Bag" gated). Verified by loading
the real `hud.js`/`hud.css` + expanded template markup against `/connect?demo=1`
under headless Chromium — desktop (Bags overlay + a bar carrying a skill and two
item slots with live ×3/×2 counts) and 390px (Bags dock sheet + the item slots
surviving the ambient row). Component catalog updated (`components.md`).

## 2026-07-19 — HUD XP strip: progress-to-level graduates to a thin ambient strip

**Status.** Third slice of the re-tiering (#141, "XP strip"). Builds on the
affects split (2026-07-18) and the overlay migration (2026-07-19). Still pending
per that issue: the Inventory overlay + item pinning, the chat channel filter,
and group density presets.

**Decision.** XP leaves the Character overlay and becomes a **thin ambient strip**
(`#hud-xpstrip`) in the center column, pinned between the terminal and the action
row. Full-width so its centered label — `XP — <pct>% to level <next>` — reads; the
gold fill is `Char.Train.xp_pct`, the level named is `Char.Status.level + 1`.
`renderXp()` sets the fill width and the label `textContent`; the strip stays
`hidden` until `Char.Train` arrives, so it never shows an empty bar. It hides in
`.hud-off` with the rest of the interface. The XP `.vbar` is **deleted** from
`renderTrain` (the Character overlay now carries only stats/resources/aux + the
Status kv), and the now-unused `.vbar.xp` fill rule is removed.

**Why.** The re-tiering rule: *a panel earns permanent space only by doing what
the scrollback can't.* Progress-to-level is glanced at constantly — every kill
nudges it — so it belongs in the always-visible ambient tier, not buried one tap
deep in an on-demand overlay. A dedicated strip (vs. crowding it into the vitals
`.vbar` cluster) keeps the "% to next level" label legible and reads as its own
thing. Ambient means both surfaces: it survives on the 390px phone above the
action slots, the only XP the player needs without opening a window.

**Notes.** Discipline unchanged: `textContent`/class swaps (no `innerHTML`), the
fill transition gated behind `prefers-reduced-motion`, tokens only (`--hud-gold`
on `--ac-bg`, light label with a dark text-shadow so it reads over both the fill
and the bare track). No new tracked assets beyond the edited `hud.js`/`hud.css`
(force-added past the `static/` gitignore) and the one-line `connect.html` markup.
Verified by loading the real `hud.js`/`hud.css` + expanded template markup against
`/connect?demo=1` under headless Chromium — desktop (strip at 62% below the
terminal) and 390px (strip survives the ambient row). Component catalog updated
(`components.md`).

## 2026-07-19 — HUD overlay migration: Gear/Character/Abilities/Who leave the columns; the right-column tab bar is gone

**Status.** Second slice of the re-tiering (#141, "overlay migration"). Builds
on the affects split (2026-07-18). Still pending per that issue: the XP strip,
the Inventory overlay + item pinning, the chat channel filter, and group density
presets.

**Decision.** The four reference surfaces graduate from column panels / right-
column tabs into **micro-menu overlay apps** (the extension model from
2026-07-17), and the right-column **tab bar is removed**:

- **Equipment → the Gear overlay** (`equipment`, Ctrl+G). **Character → the
  Character overlay** (`train`, Ctrl+K). **Abilities → the Abilities overlay**
  (`abilities`, Ctrl+B). **Who → the Who overlay** (`who`, Ctrl+U). Each is a new
  `OVERLAYS` entry that renders its existing panel into `#hud-overlay-body`
  (desktop window) or the dock sheet (phones) — same registry the Professions
  and Map apps use.
- **Availability-gated launchers.** Like Professions/Map, each app's micro
  button + dock button appears only once its feed has data (`updateMicro` on the
  `Char.Equipment` / `Char.Train` / `Char.Status` / `Char.Skills` / `Char.Who`
  deltas), so a launcher never opens an empty window and its Ctrl-key only
  shadows the browser default while there's something to show.
- **Status folds into Character.** The old Status tab was, after the affects
  split, just five reference rows (align, gold, to-level, bank, remort). Rather
  than mint a sixth overlay for it, its `Char.Status` kv is rendered **inside the
  Character sheet** below the train stats — one character-reference surface, not
  two. `renderStatus`/`#panel-status` are deleted.
- **The right column is now the two persistent panes** it should be: **Tracked
  Spells** (pinned, from the affects split) over **Chat** (grows to fill). No tab
  bar, no `setTab`/`activeTab`, no `.panel.tab`. Overlay panels render **bare**
  (the window/sheet chrome supplies the title) — Equipment and the Character
  sheet drop their old collapsible `panelHeader`, matching Professions.
- **Dock reorder.** The phone dock now reads persistent-first (Room · Here ·
  Group · Tracked · Chat) then the reference overlays (Gear · Bag · Char · Skills
  · Who · Craft · Map), mirroring the tier order.

**Why.** The re-tiering rule: *a panel earns permanent column space only by doing
what the scrollback can't* — live timers, at-a-glance bars, spatial layout. Gear,
the character sheet, the ability browser, and Who are all **consulted on demand**,
not monitored, so they don't earn a column (and on a phone there was never room).
Moving them to overlays clears the left column down to the combat surfaces (Group
· Here, above the pinned rose) and the right column to the two things you *do*
monitor across a fight (Tracked Spells, Chat). Folding Status into Character
reduces surfaces instead of fragmenting a five-row list into its own window.

**Notes.** Inventory (Bags) stays a left-column panel for now — its overlay
migration + item pinning is a later slice. Discipline unchanged: `el()`/
`textContent`, `data-cmd` for every action, tokens only, motion gated; the
Abilities filter/chips pin via `position: sticky` in the overlay body exactly as
they already do in the dock sheet. No new tracked assets beyond the edited
`hud.js`/`hud.css` (force-added past the `static/` gitignore). Verified by
loading the real `hud.js`/`hud.css` + expanded template markup against
`/connect?demo=1` under headless Chromium — desktop (each overlay opened) and
390px (dock sheets). Component catalog updated (`components.md`).

## 2026-07-18 — HUD affects split: ambient self-affect strip + Tracked Spells panel

**Status.** First slice of the re-tiering below (#141, "affects rework").
Realizes the stub's affect decisions; the rest of that entry (XP strip, item
pinning, overlay migration, Bags aggregation, group density) is still pending.

**Decision.** `Char.Affects` is now rendered in two places keyed to how each
kind is consumed, and the old Status-tab affects list is deleted:

- **Self buffs/debuffs → an ambient icon strip by the vitals** (`#vitals-affects`
  in the topbar, `renderSelfAffects`). One bare 26px tile per affect — buff
  green, debuff red — from `iconName({name})` (the same keyword heuristic the
  action bar uses). The tile is silent until the affect is within `AFFECT_SOON`
  (**60s**) of dropping; then a corner countdown chip appears and the tile
  pulses (amber glow, `prefers-reduced-motion`-gated). So a quest group's ~10
  long buffs stay a compact wrapping row and only the thing about to lapse pulls
  the eye. The strip survives on phones (it's ambient) as a full-width row under
  the vitals; it hides entirely when you have no affects.
- **Maintained magic → the Tracked Spells panel** (`#panel-tracked`,
  `renderTracked`) — a persistent, collapsible right-column panel pinned **above
  the tab bar** by CSS `order` (placePanels re-appends across a phone↔desktop
  swap, so DOM order can't be trusted). Rows are **icon · name · `› target` ·
  timer · release**, **expiry-sorted** (soonest-to-drop leads), with the target
  colour-coded by relationship — **self** (dim), **group-mate** (`--hud-group`
  teal, matched against `Group.Update` members/allies), **foe** (`--hud-tgt`
  magenta, i.e. an enemy debuff you sustain). A row within `AFFECT_SOON` warms
  to the caution colour. `release` reuses the existing `release spell <skill>
  <handle>` command. Named **Tracked Spells**, never *sustained* — *sustained*
  is a distinct in-game mechanic.
- **Phone alarm.** The panel can't be ambient on a phone (it lives in the dock
  sheet), so a maintained spell nearing expiry raises a pulsing caution dot on
  the dock's **Tracked** button (`markTrackedAlarm`, computed from the feed data
  so it fires even while the panel is collapsed/off-screen).

A per-second `tickAffects()` (from the existing init interval, replacing the old
`.aff-time` sweep) counts the timers down and re-evaluates soon/alarm **in
place** — the tile pulse and row tint aren't restarted each tick, and the whole
thing needs no new feed between server updates.

**Why.** Buff/debuff timers are the one thing scrollback handles worst and the
most decision-critical state a caster/healer has; they were buried in a
right-column Status tab you can't watch during a fight. Splitting affects by
interaction — glance-constantly vs. monitor-across-a-fight — puts the timers
where the eye already is (the vitals) and the maintained cockpit where it earns
persistent space, while collapsing the low-value reference (the Status tab's
resource list stays; its affects are gone).

**Notes.** Discipline unchanged: `el()`/`textContent` only, every command
through the delegated `data-cmd` path, colours from tokens, motion gated. New
tracked CSS/JS were force-added past the `static/` gitignore. Verified by
loading the real `hud.js`/`hud.css` + template markup against `/connect?demo=1`
(plus an injected combat-affects state) under headless Chromium at desktop and
390px. Component catalog updated (`components.md`).

## 2026-07-18 — HUD re-tiering: ambient affects/XP, pinnable items, Tracked Spells, overlay migration

**Status.** Agreed direction, tracked in isharmud/ishar-web#141 — recorded here
before implementation so the plan is the standard, not discovered per-PR.
Realized incrementally (see the issue's sequencing); annotate/supersede these
points as each piece lands.

**Decision.** The three-tier placement model (see 2026-07-17, "The HUD extension
model") is applied to the *whole* `/connect` surface, not just admin/overlays.
Every surface is sorted by how it's consumed:

- **Ambient** (always visible): vitals, action bar, **XP strip**, **self
  buff/debuff timer icons**, compass rose.
- **Persistent, collapsible** (side columns / phone dock): Group, Here, Room
  (keeps its Rose\|Map tab pair), **Tracked Spells**, Chat. The column is a
  flexible collapsible stack the player curates (`panel-h-toggle`/`isCollapsed`),
  **not** fixed allocation — this is what lets Group scale from empty (solo) to a
  raid healer's whole column.
- **Overlay** (micro-menu): Equipment, Bags, Character, Abilities, Who. The
  right-column tab bar dissolves.

The specific calls:

- **Affects split by interaction, not by target.** Self buffs/debuffs → an
  ambient icon row by the vitals (bare icons; a countdown chip appears and the
  tile pulses *only* near expiry, so ~10 quest buffs stay a compact wrapping
  row). The magic *you* maintain → a **Tracked Spells** panel: spell · target ·
  timer · release, expiry-sorted, target color-coded. Both already come from
  `Char.Affects` and the renderer + `release spell` exist in `renderStatus`;
  this lifts them out of the buried Status tab. Name is deliberately **"Tracked
  Spells"** — *sustained* is a specific in-game mechanic.
- **XP graduates to ambient.** A thin strip on the action row (`Char.Train.xp_pct`,
  already computed); the Character panel becomes an overlay.
- **Action-bar slots generalize from skill to command.** A slot may hold a skill
  *or* a keyword command, so consumables pin (`quaff glowing`) with a live count
  and gray-out driven by matching `vnum` against `Char.Inventory`, verb by item
  `type`. Ships **with** the Inventory→overlay migration so fast consumable
  access isn't lost.
- **Bags overlay aggregates worn + carried** containers (join `Char.Equipment` +
  `Char.Inventory`), provenance-tagged, closed/locked honored.
- **Group density is two presets, not a field-picker.** Full (HP/MP/MV triple +
  chips) and Compact (HP bar · % · one status marker · range); scrolls; collapse
  retained.

**Why.** The terminal is the product; a panel earns permanent space only by
doing what the scrollback can't — live timers, at-a-glance bars, spatial layout,
tap-to-act. Buff/debuff timers (the one thing text handles worst) were buried in
a tab; low-churn reference held column space it didn't earn; phones had no room
for either. Tiering by consumption frequency, keeping the columns collapsible,
and adding a compact group density fix all three — and it needs **no new data**:
everything renders from GMCP feeds the game already sends (`/connect?demo=1`).

**Notes.** Out of scope / future: per-member group affects and enemy debuffs are
not in the feed today; when `isharmud/ishar-mud` emits them, render on the
party-frame / target frame, not a global list. Design mock + generator live at
`docs/design/hud-retiering/` (throwaway; remove once landed). Update
`components.md` as pieces ship.

## 2026-07-18 — Surveys: an in-house survey engine, and the `.ac-opt` option row

**Decision.** Player surveys are a first-class site feature (`apps/surveys`)
rather than an external tool: structure is authored in Django admin (survey →
sections → questions → options; five kinds: single, multi with a pick cap,
matrix grid, ranked picks, free text, each with an optional "Other: ___"
write-in), lifecycle is a manual Draft/Open/Closed switch plus an optional
opens/closes window, players get `/surveys/` (login required, one submission
per account, enforced by a DB unique constraint), and staff (Eternal+) read
`/surveys/<slug>/results/` — per-question aggregates, an individual-response
browser, CSV export. Submission is the site's standard fetch + `JsonResponse`
POST; validation lives once, server-side (`apps/surveys/services.py`).

**Why.** Off-site survey tools lose the account identity (who answered — the
segmentation signal a ~10-player game actually needs), can't gate to one
response per *account*, and put the data somewhere the dashboards can't reach.
The tables are site-owned (`managed = True`, like notes) — the game never
touches them.

**New components.** `.ac-opts`/`.ac-opt` — the compact radio/checkbox answer
row (`.ac-toggle`'s lighter sibling for long option lists; same hidden
`.btn-check` pattern, amber-filled `__mark` disc, `--box` squares it for
checkboxes) with `.ac-opt-other` pairing a pick with its write-in field.
`.ac-q` — the question block (numbered text, hint, inline error, `--invalid`
danger edge). Matrix rows reuse `.ac-seg--wrap`; ranked picks are labeled
`.ac-field` selects (`.ac-rank` grid) — ordinal dropdowns beat drag-ranking on
phones and need no new machinery. Results reuse `.ac-bars` (counts + rank
scores), `.ac-table` (matrix grids), `.ac-quote` (free text).

**Notes.** `{% crumb %}` gained a prebuilt-`url` param for routes needing
arguments. The nav/portal "Surveys" pill (`SURVEYS_OPEN`) counts accepting
surveys the account hasn't answered, mirroring `PATCH_NOTES_UNREAD`.
Lifecycle is driven from the site, not only the admin: the surveys list gives
Gods Open/Close/Reopen buttons (POST + `JsonResponse`, the action-view
convention) plus edit/new links into the admin builder — Django admin is where
structure is *authored*, the site page is where a survey is *operated*
(consistent with the deploy/season console split). An explicit Open clears an
already-elapsed `closes_at` so "Reopen" never lands in a still-closed window.

## 2026-07-17 — HUD map fast-follow: cross-zone viewing + navigation

**Decision.** The mapper (shipped earlier today) was single-zone: it only ever
drew `cur.zone`, so you couldn't look at an adjacent zone or route into one.
Two changes lift that ceiling, both client-side (`hud-map.js` + one CSS rule);
the server already ships everything needed (each zone graph's `out` array
carries `zone`/`zname`/destination-vnum for every cross-zone exit).

1. **Viewing is decoupled from standing.** The big map gained a *viewed zone*
   (`bigView.zone`, resolved by `viewedZone()`) distinct from the player's
   `cur.zone`. Tapping a discovered border room offers **"Go to &lt;zone&gt; →"**
   (one entry per adjacent zone it borders); selecting it loads that zone's
   graph on demand and points the map at it while the player stays put. The
   toolbar label shows **"&lt;name&gt; · viewing"** and the ◎ button lights up as
   **"Return to my location"**. The minimap is untouched — it always follows
   the player; cross-zone browsing is a big-map affordance only.
2. **Pathfinding spans zones.** `findPath` is now zone-agnostic: BFS over the
   union of *loaded* zones, following in-zone edges **and** cross-zone `out`
   edges, still gated to discovered sources with a frontier room admissible
   only as the destination (the original autowalk safety rule, unchanged —
   navigation never uses knowledge the player lacks). The one-step-at-a-time
   walker already keys on the destination vnum, so it crosses a zone boundary
   with no engine change: the border step's confirming `Room.Info` lands in
   the neighbor, `enterZone` flips `cur.zone`, and the walk continues. Multi-hop
   works to the extent the intermediate zones are loaded; the guaranteed case —
   routing into a directly adjacent, previously-visited zone — is what the
   "Go to" flow loads for you.

Also fixed in the same pass: a **shown path now resolves.** "Show path"
highlighted a route but never cleared, so it lingered after you arrived. It now
trims the leg behind you as you walk and clears entirely on reaching the
destination (`shownPathOnRoom`, called on every sighted room); it also clears on
reset. Autowalk already resolved on arrival — this brings the passive highlight
in line.

**Why.** A world map that can't look past the room you're standing in is a
minimap with extra steps; "where's the guildmaster two zones over" is exactly
the question a map should answer. The green-field mandate favors the honest
generalization (one graph search over all loaded zones) over a bolt-on
"adjacent-only" special case, and the server contract already carried the
cross-zone data — the ceiling was purely client-side.

## 2026-07-17 — HUD map: server graph + client fog, deterministic layout, canvas rendering

**Decision.** The HUD gets a world map (isharmud/ishar-web#125), built on four
load-bearing choices:

1. **The server serves the whole zone graph; the client renders fog.**
   `/connect/map/graph/<vnum>/` returns the zone's full room/exit graph from
   the game's authoritative `rooms`/`room_exits` tables (hidden exits
   excluded, exit keys normalized **byte-identically** to the game's
   `gmcp_exit_key()` so edges line up with live `Room.Info`). The UI reveals
   only rooms the account has visited plus a one-exit frontier of dashed,
   nameless stubs. *Honest caveat:* the full graph is in the payload —
   devtools can read it. For this audience that trade (stable layout, no
   discovery-time redraw churn) beats engineering spoiler-proofing; the
   exploration reward is UX, not security.
2. **Per-account persistence in site-owned tables.** `web_room_discovery` and
   `web_room_note` are `managed=True` (the `web_login_token` shared-DB
   pattern: plain `account_id`, no cross-ownership FK), so fog and notes
   follow the player across phone and desktop. Discovery mirrors to
   `localStorage` (`ishar.mapSeen.<zone>`) and batch-flushes; local-only
   rooms self-heal to the server. Guests get the rose only.
3. **Deterministic layout, recomputed not persisted.** The world has no
   coordinates — it's a directed graph with non-Euclidean geometry. Layout is
   a pure function of the zone graph: BFS from the smallest vnum ordered by
   `(depth, vnum)`, Mudlet-style edge-stretch (2–4×) when the ideal cell is
   occupied (this resolves the classic first-zone n→e→s→w loop), a fixed
   spiral as last resort, dogleg polylines for contradictory edges (portal
   badges when far apart), named exits as portals, u/d as z-planes.
   Determinism means recompute-on-load is safe and cheap — no stale-layout
   cache class of bugs; the graph JSON itself is browser-cached via ETag.
4. **Canvas, not SVG/DOM.** A zone is hundreds to ~2k rooms; one canvas node
   with a single draw pass hits phone-smooth pan/zoom where retained DOM
   would not, hit-testing is O(1) on the integer grid, and `fillText`-only
   sidesteps the innerHTML discipline entirely. This is a **scoped
   deviation** from the "no client-side chart rendering" stance: the map is
   a live game surface, not staff data-viz. All colors still live in CSS
   (`--hud-ter-*` + shared inks) and are read once via `getComputedStyle`.

**Placement.** Per the extension model: the always-visible minimap shares the
pinned Room panel as a **Rose | Map tab pair** (zero new real estate; the
phone tap-to-move rose overlay is untouched); the big map is an **overlay
app** (`Ctrl+M`, micro-menu/dock). `setOverlay` now stamps
`data-app` on `#hud-overlay` so CSS can size the window per app.

**Visibility gate.** The game's redacted `Room.Info` (no `num` — the player
can't see; isharmud/ishar-mud#1699) never touches the map: no discovery, no
graph writes, ring removed (keeping it would lie), minimap dims behind
"location unknown", autowalk aborts; the next sighted room recovers
automatically.

**Autowalk safety rules.** Pathfinding runs over the *discovered* graph only
(frontier rooms admissible solely as destination) — navigation can't use
knowledge the player doesn't have. The walker sends one step, waits for the
confirming `Room.Info`, pauses 250ms; it aborts on wrong/missing room, 5s
timeout, combat, disconnect, Esc, or the player's own command — **player
input always wins**, and every stop states its reason on the cancel chip
(never fake game output).

**The `registerMap` seam.** The mapper is a sibling IIFE (`hud-map.js`,
~1.5k lines) attached through one `IsharHUD.registerMap()` call; hud.js hands
it a small context (el/fill/send/menus/tips) and calls
`onRoom/renderMini/renderOverlay/onReset/onConnected`. A missing or
stale-cached module degrades to the rose-only HUD. This is the pattern for
future HUD subsystems too big for `hud.js` proper.

**Why.** The map is the biggest single UX gap for new players in a 20k-room
world, and every alternative design either leaked unexplored content (full
map), produced unstable geometry (pure client discovery mapping), or taxed
`hud.js` beyond maintainability (inline implementation).

## 2026-07-17 — Recipe browser fast-follow: anatomical category order, filters/search/collapse, batch-craft queue, craftable-count badge

**Decision.** The Professions recipe browser (shipped the same day) gets a
usability pass, all client-side (`hud.js` + `hud.css`); the game already
supports everything consumed here.

- **Category order is a web concern.** The game lists recipe categories
  alphabetically (`compare_category_summary`, `strcasecmp`). The browser
  instead orders them **by paperdoll slot — head → feet, with the held items
  (weapon, shield) in their worn position (below hands/gloves, above the
  waist) rather than dangling at the end; any unknown category falls to a
  middle band (alpha); `transmutation` / `general` / `misc` sink to the
  bottom** (`categoryRank` in `hud.js`). Enchanting's gear-slot categories
  then read like a paperdoll (Head, Body, Weapon, Shield, Feet,
  Transmutation) rather than the alphabetical Body → Feet → Head → Shield →
  Transmutation → Weapon. The slot list is anchored on the game's full
  `gear_names` set, so every gear-slot category is covered now and forward;
  free-form theme categories (Draughts, Reagents, Smelting, …) hit the alpha
  band — exactly the game's own order, so no regression.
- **Rank loses its `r` prefix** — a bare tier-colored number
  (`.recipe-rank`). The old `✓` craftable mark is replaced by a
  **craftable-count badge** (`.recipe-avail`): green `×N` computed the same
  way the game's `recipe_available_count` does (`min` over item+treasure
  components of `floor(have/need)`; location comps ignored), `✓` when ready
  but unbounded/targeted, red `Missing` otherwise. Count and rank are
  deliberately distinct pills so they can't be misread for each other.
- **Filter + search + collapse.** A per-profession search box and filter
  chips (an **Available** toggle — persisted — plus one chip per category)
  reuse the abilities overlay's `.ab-search`/`.ab-chip` styling via shared
  CSS selectors (one rule, two surfaces — the reduce-entropy move rather than
  a forked look). Category headers double as **collapse** disclosures.
- **Batch-craft queue.** Targetless recipes disclose a `−`/`+`/editable/**Max**
  stepper + **Craft ×N** that sends `<verb> <recipe> <count>` — the game's
  existing craft chain (cap 99). The quick inline **Craft** (=1) is hidden
  while the detail is open so there's exactly one craft action per state.

**Why.** The browser launched alphabetical, all-caps-header, single-craft, and
count-less; the phone-first playerbase asked for order that matches how they
think about gear, a way to find one recipe in a long list, and the batch craft
they already have in-game (`fabricate steel ingot 3`). Mirroring the game's
`available` math keeps the ×N honest.

**Notes.** Verified against the real render code via `?demo=1`-style feeds in a
headless-Chromium harness (desktop overlay + phone sheet; `scrollWidth ==
innerWidth` at the narrow viewport — no horizontal overflow; the queue row
`flex-wrap`s before it can). Not exercised against a live GMCP session — the
owner's on-prod check. Relates to ishar-web#124, PR #123.


## 2026-07-17 — The HUD extension model: three surface tiers, and the micro-menu + overlay convention

**Decision.** The HUD now has a **definitive placement rule** for every new
feature. Three tiers, by how the player consumes the information:

1. **Ambient** — glanced at every second: the vitals topbar, the action bar,
   the compass rose. This set is **closed**; adding to it means arguing (in a
   new ADR) that something else leaves. Screen real estate here is the
   scarcest resource the client has.
2. **Persistent panels** — *monitored* across a session: group, occupants,
   gear, bag, chat — the desktop side columns and the phone dock/sheet. This
   set is now **closed by default**: a new feature does not get a column
   panel just by existing.
3. **Overlay apps** — *consulted on demand*: professions, and any future
   quest log / recipe browser / achievements / reference view. An overlay is
   a transient, dismissible surface — opened from the **micro-menu**, closed
   by `Esc`, outside-click, its ✕, or its own toggle. **One overlay at a
   time.** Nothing inside an overlay may be required mid-combat; if a
   feature needs a per-second glance it belongs (by exception) in tier 1/2.

**The micro-menu.** A row of small icon buttons docked at the **right end of
the action-bar row** (`#hud-actionrow` = `#hud-hotbar` + `#hud-micro`) — the
WoW micro-menu, deliberately: players already have a mental slot for "little
buttons next to the skill bar that open windows". Each overlay app registers
one button, one hotkey, and one renderer in the `OVERLAYS` table in `hud.js` —
the registry is the single point of extension. Buttons may carry at most a
**dot badge** (something changed while closed) and a **thin progress strip**
(a long-running activity, e.g. an active craft): ambient-lite signals, no
text, no counts.

**On phones there is no separate micro-menu** — the dock *is* the phone's
micro-menu. An overlay app adds a dock button like any panel and opens in the
bottom sheet; `placePanels()` re-homes the same panel node between the
desktop overlay container and the sheet. One renderer, two presentations.

**Hotkeys.** Overlay hotkeys are **`Ctrl`+letter** (strict single-modifier
guards, same discipline as the action bar's `Alt/Ctrl+digit`), chosen
mnemonically: `Ctrl+P` = Professions. The keydown handler swallows the event
only when the HUD is on and the overlay actually toggled, so terminal/browser
behavior survives everywhere else. `Esc` closes the open overlay before
anything else claims it (the HUD's listener registers first and stops the
event, by design). **Reserved letters:** `l` (`Ctrl+L` clears the terminal —
a page binding the overlay handler would silently shadow). Shadowing a
browser default (`Ctrl+P` = print) is a deliberate trade, taken only while
the app has something to show.

**Why.** The tabs/collapsible-panel pattern was quietly becoming the answer to
every new feature, and it doesn't scale: each addition taxes the side columns
(desktop) or lengthens the dock crawl (phone), and most new data — professions
included — is reference material, not monitoring. Naming the three tiers turns
"where does this go?" from a per-feature debate into a lookup. The micro-menu
buys unbounded extension for ~30px of an already-existing row.

**Migration notes.** Existing tier-2/tab residents that are really reference
views — the **Abilities browser** and **Who** are the clear candidates, and the
gear/history popovers should eventually converge on the same overlay
primitive — migrate opportunistically, each as its own change. The
Professions overlay is the reference implementation of the whole convention
(`#hud-overlay`, `.micro-btn`, `OVERLAYS`, `Ctrl+P`).

---

## 2026-07-16 — HUD icons: a standardized map everyone inherits, and the `.hud-tip` tooltip convention

**Decision (icon resolution).** Skill icons are a **standardized set every player
inherits**, not a per-player craft. The client resolves an icon in this order:

1. **Personal pick** — the player's own `ishar.icons` override (opt-in, top).
2. **Server-provided** — a future authoritative `icon` on the `Char.Skills`
   GMCP feed (see the game-side spec below). Preferred as soon as it exists.
3. **Curated web map** — `apps/connect/skill_icons.py`: `SKILL_ICONS`, keyed by
   the **normalized skill name** (the key `hud.js` already derives from the
   feed), injected into `/connect` via `{{ skill_icons|json_script }}` →
   `IsharHUD.init({skillIcons})`. **All 462 skills are mapped.** This is the
   standardized default; it overrides the heuristic and everyone gets it.
4. **Keyword heuristic** → **type/category fallback** — the client-side
   `ICON_RULES` in `hud.js`, now only the safety net for skills added after the
   map was last generated. A partial map is fine.

Every candidate is validated against the sprite's symbol set before it renders,
so a stale override / map typo / bad server value falls through instead of
showing a blank.

**Why (name-keyed, not id-keyed).** The skill list is finite, known, and
game-owned; a heuristic is a good bootstrap but distinct skills that share a
keyword collapse to one glyph. The `Char.Skills` feed carries the skill's
**name** (and id), so the web map keys by the normalized name — readable and
directly hand-editable. Rename-brittleness is acceptable (a rename simply falls
back to the heuristic), and the **rename-proof authority is the game-side `icon`
field** below, not the web map. Shipping it site-side (not per-device) means it
is inherited with zero setup — the property we actually want.

**Tooling (the names live only in the shared DB).** `python manage.py
dump_skills` emits `[{id, enum_symbol, name, type}]`. The map was built by
running the `hud.js` keyword heuristic over that dump, then hand-authoring
overrides for the ~172 skills the heuristic didn't match and thematic
corrections (Ishar's monk *Way of the …* forms, Totems, Remembrances, Cobra
Venom, etc.), and adding ~24 thematic glyphs to the sprite (animal forms, mind,
time, phoenix). Each entry carries a `# Skill Name` comment; regenerate the same
way when skills change.

**Game-side authority (speced, not built here).** The eventual home for the
standardized map is the game itself: add an `icon` column to the `skills` table
(edited in the same admin as the rest of the skill) and emit it on
`Char.Skills`. Then **every** client — web HUD, Mudlet, player scripts —
inherits identical icons, new skills get one with no web deploy, and the web
`SKILL_ICONS` map becomes a fallback. The HUD *already* prefers a server-sent
`icon` (layer 2 above), so this is a drop-in when `ishar-mud` adds it. Tracked
for the game repo; the web side needs no further change to consume it.

**Decision (tooltip convention).** The HUD gets **one** tooltip primitive,
`.hud-tip` (built in `hud.js`, styled in `hud.css`). It is **terse by rule**: a
bold title, an optional right-aligned **key chip** (the hotkey, e.g. `Alt+1`),
and **at most one status line** (type · %, with a red cooldown/mana/position
token when blocked). Any element opts in with `data-tip="text"`; the action bar
supplies structured tips. It shows on **hover and keyboard focus** (focus makes
hotkeys discoverable) and **only on hover-capable pointers** — coarse/touch
pointers keep the long-press context menu, so nothing load-bearing lives in a
tip. Content goes in via `textContent`; the show animation is a 100 ms fade
gated behind `prefers-reduced-motion`.

**Why.** The action bar's behaviour (hotkeys especially) needed explaining, and
the native `title` attribute is slow, unstyleable, can't show a key chip, and is
invisible on touch. One small styled convention — kept deliberately terse
(verbosity is not good UX) — teaches the binding without a wall of text, and is
reusable for any future HUD affordance via `data-tip`.

## 2026-07-16 — HUD action bar: WoW-style icon slots, hotkeys, and a self-hosted game-icons sprite

**Decision.** The bottom hotbar becomes a proper **action bar**: fixed,
**numbered, hotkey-addressable slots** instead of a reflowing quick-bar.

- **Ordered slots supersede favorites.** The old unordered `ishar.favs` set is
  migrated (in insertion order) into an ordered `ishar.slots` array — up to
  **20 slots across two pages of ten**. A slot's number is its identity
  ("slot 1 is always Fireball"), so trailing empties are trimmed but interior
  holes are kept as visible, numbered drop targets. Nothing pinned yet →
  **auto mode** still offers a capped set of usable damage/heal skills so the
  bar is useful out of the box; pinning anything switches to **custom mode**.
- **Icons come from Game-Icons.net** (`img/game-icons.svg`, a curated
  **166-glyph** subset, **CC BY 3.0**, self-hosted, recolored via
  `fill:currentColor`). The game sends no icon metadata, so a skill's glyph is
  chosen client-side: **user override → keyword rule → type/category
  fallback** (`ICON_RULES` / `iconFallback` in `hud.js`, mirrored by
  `scratchpad/iconset.js` which the sprite generator reads). Per-skill
  overrides persist in `ishar.icons` and are chosen from a themed picker.
- **Compact display.** A slot is **icon + slot-number badge** only; the always-
  on skill % is gone. Verbose detail moves to the **native hover tooltip**
  (name · % · type · cooldown/mana/position or the exact command) and, on
  touch, the existing **long-press context menu**. Cooldowns show a **radial
  sweep** (a `conic-gradient` wedge driven by a `@property --sweep` angle,
  transition gated behind `prefers-reduced-motion`) plus the seconds; non-
  cooldown blocks show their reason ("MANA", a min-position).
- **Hotkeys.** **Alt+1…0** fire the visible page's slots (slot 10 = key "0");
  **Ctrl+1…0** is wired as a bonus; **Alt+`** pages the bar.
- **Lock, then rearrange (WoW's "Lock Action Bars").** The bar is **locked by
  default** — taps and hotkeys fire, nothing drags, so combat is accident-free.
  A padlock toggle flips to **edit mode**: taps stop firing and instead
  **rearrange** (drag on desktop, or tap-a-slot-then-tap-its-destination, which
  also works on touch); hotkeys are suppressed while editing. The unlocked state
  persists (`ishar.barUnlocked`). "Move ◄/►" stays in the ability menu as an
  always-available safe reorder even when locked.

**Why.** The plumbing for a real action bar already existed (GMCP-fed
cooldowns, mana/position gating, target-aware casting, a context menu) — it
was wearing text where WoW muscle memory expects an icon grid. Numbered,
stable slots are what make hotkeys meaningful, and moving the % to hover
*reduces* on-screen text (the green-field "reduce entropy" mandate) while
adding function. Game-Icons.net is the open-source standard for skill/spell
art and its glyphs are single-path `currentColor`, so they drop into the dark
console and tint by school with zero color-management.

**The `no new frontend libraries` deviation, recorded deliberately.** Shipping
a game-icons sprite adds a **new self-hosted asset** (~250 KiB / ~75 KiB
gzipped), which the frontend rule (`CLAUDE.md`) otherwise forbids. This is a
**scoped, intentional exception**, not a precedent to add more: it is a
*curated subset* (not the 4,000-icon set), self-hosted (no CDN, no runtime
dependency, no build step), and attribution lives beside it
(`img/game-icons.ATTRIBUTION.txt`, CC BY 3.0). Bootstrap Icons remains the
sprite for everything else; game-icons is *only* the skill-art vocabulary.

**Honest caveat (documented in `/help`).** Browsers reserve **Ctrl+1…9** for
tab-switching and web content usually cannot veto it, so in a normal tab
**Alt+digit is the reliable path** (Chrome/Chromium/Safari; Firefox reserves
Alt+digit too). Ctrl+digit comes fully alive when the HUD runs
installed/fullscreen (no tab strip). The slot number is painted on every
button so taps work everywhere the hotkey is browser-eaten.

**Discipline.** Unchanged: `el()`/`textContent` only (icons are built with
`createElementNS` + a sanitized `#gi-<name>` href, never `innerHTML`); every
command through `safeCmd()`; tokens for all colors; ≥44 px touch targets; the
sprite is force-added past the `static/` gitignore. No new *library* — one new
self-hosted asset, per the recorded exception above.

## 2026-07-15 — Web client: NUL-sentinel control channel and liveness policy

**Decision.** Issue #74. Websocket text frames starting with NUL (`\x00`) are
formally the telnet bridge's out-of-band **control channel**: server→client
`\x00ECHO_ON/OFF`, `\x00GMCP <msg>`, `\x00PONG`; client→server `\x00PING`.
The consumer answers PING with PONG only while its telnet leg is healthy (a
dead bridge answers with a 4502 close), and **never forwards a NUL-prefixed
frame into the game**. Client liveness policy: a 45 s visible-tab probe
interval plus probe-or-force-reconnect on wake events (tab visible, `online`,
bfcache `pageshow`); going offline **parks** reconnection until the network
returns instead of burning the backoff ladder; a clean close (code 1000, the
game ended the session) is never auto-revived. The consumer also introduces
itself to the game on GMCP negotiation (`Core.Hello` "IsharWeb" +
`Core.Supports.Set` naming the packages the HUD consumes).

**Why.** Phones switch networks and freeze tabs; a half-open socket looks
OPEN and goes nowhere, and the #85 reconnect ladder only fires when the
browser *knows* the socket closed. The probe closes that gap; the offline
park keeps the ladder meaningful; the never-forward rule closes a latent
injection hole where crafted control frames could reach the telnet stream.

## 2026-07-15 — Web client: session continuity lives in web storage; xterm addons are within the xterm decision

**Decision.** Issue #74. Continuity storage is split by scope: **localStorage**
for device-level state — `ishar.history` (command history, last 200),
`ishar.aliases`, `ishar.settings` (gear-menu toggles) — joining the existing
`ishar.fontsize/hud/tab/colL/colR`; **sessionStorage** for per-tab session
state — `ishar.term`, the terminal scrollback re-encoded to clean ANSI
(last 1500 lines, ≤512 KB, front-truncated at a line break) on
pagehide/tab-hidden and replayed with a dim divider on the next load.
Reconnects (manual included) no longer clear the terminal, and the HUD's
`reset()` keeps the chat log — chat is history, not game state. Chat does
*not* persist across page loads. Vendoring `@xterm/addon-serialize` and
`@xterm/addon-search` (0.13.0/0.15.0, the pairs for the vendored xterm
5.5.0) is ruled **within the existing xterm decision**, not new frontend
libraries: same package family, same self-hosted minified-UMD form as the
fit/web-links addons, feature-checked so a missing file degrades cleanly.

**Why.** The one thing a player wants after a drop or a fat-fingered reload
is what just happened. sessionStorage is deliberately per-tab (no multi-tab
clobber, no stale week-old logs); passwords never enter history (the
pipeline bypasses password mode — also fixed retroactively).

## 2026-07-15 — Web client: the `/` client-command namespace; stacking on by default with a comm guard

**Decision.** Issue #74. Input lines starting with `/` are handled in the
browser (`/alias`, `/unalias`, `/stack`, `/settings`, `/clear`, `/help`;
`//text` escapes a literal `/`). Aliases expand once (no recursion), support
`$1`–`$9`/`$*`, and pass a safeCmd-style guard. **`;` command stacking is on
by default** (owner's call) with the hazard managed two ways: a line whose
first token (2+ chars) prefix-matches a comm verb (say/tell/gossip/…) or
starts with the say-quote `'` never splits — so `say hi; how are you` stays
one command while `e;n;w` walks (single letters stay splittable: `e` is
east, not emote) — and `;;` sends a literal `;`. Password entry (server
ECHO suppressed) bypasses the entire pipeline. Touch history is a popover
(`#history-pop`) anchored to the input, not the HUD sheet: it must work with
the HUD off, and the sheet is mobile-only and re-parents panels.

**Why.** These are the ergonomics every desktop MUD client ships; doing them
client-side keeps the game's parser untouched. The comm guard + `;;` escape
kill the classic "split my sentence" misfire without hiding the feature
behind a setting nobody finds.

## 2026-07-15 — HUD hot paths are DOM-built; cold panels keep esc()+innerHTML

**Decision.** Issue #74. The HUD's rendering splits by frequency. **Hot
paths** — chat (per message), the hotbar cooldown tick (per second), the
vitals bars (every game pulse) — build/update real DOM nodes
(`createElement`/`textContent`, cached refs, in-place width/text updates,
identical-payload skip for `Char.Vitals`). **Cold panels** — room, equipment,
inventory, train, status, who, re-rendered at human-action frequency — keep
their `esc()`+innerHTML templates as a documented, scoped exception to the
site-wide "textContent, never innerHTML" rule. Hotbar buttons always carry
both the countdown and percent spans; a `.cooling` class picks which shows.

**Why.** Rebuilding 200 chat lines per message and every hotbar button every
second is real waste on a phone on battery; rewriting six cold panels to DOM
building buys nothing measurable and doubles the markup surface. The esc()
discipline in the cold templates is centralized and audited — the exception
is a boundary, not an erosion.

## 2026-07-13 — `/skills` shows only what a mortal may see (visibility gate)

**Decision.** The public skill pages replicate the game's mortal-visibility
predicate (ishar-mud `info.c` `stack_skills_by_type` mort_only path), not a raw
read of `class_skills`. A skill is shown only if **(1)** its `skill_type` is
Skill / Spell / Passive — Craft, Enchant, and the internal Type marker are
excluded (`skill_types_t` enum: TYPE=0, SKILL=1, SPELL=2, CRAFT=3, ENCHANT=4,
PASSIVE=5 → show 1/2/5); **(2)** some **playable** class can learn it
(`class_skills.min_level >= 0 AND max_learn > 0`) or some **playable** race can
(`races_skills.level >= 0`) — mirroring `can_class/race_learn_skill >= 0`; and
**(3)** it isn't gated to a not-yet-live season (`seasons.new_features_on` off
→ the 13 gated `enum_symbol`s are hidden). One predicate,
`apps/skills/utils.visible_skills()`, gates the index, the detail page,
`find_skill_by_name` (so the `help <skill>` fallback and direct URLs 404 for
hidden skills), and every "did you mean" suggestion. Class/race associations on
a detail page are likewise filtered to playable + learnable, mirroring
`display_skill_full`'s mortal loops.

**Why.** A public, crawlable page must not surface deprecated enchants,
immortal / mob-only skills, or unreleased-season content the game deliberately
hides from mortals (they were cluttering the Mage/Necromancer lists). Reading
raw join rows exposed all of it; the centralized predicate is the single source
of truth so the four entry points can't drift.

## 2026-07-13 — DB-driven skill/spell pages (`/skills`) and the help→skill merge

**Decision.** The dormant `apps/skills` app is now a public surface: `/skills/`
(a searchable index grouped by class, plus a "Racial" bucket) and
`/skills/<name>/` (one skill/spell), built entirely on existing `.ac-*`
components — `.ac-hero`, `.ac-panel`, `.ac-tablewrap`/`.ac-table` for the
"Learnable By" class/race levels, `.ac-kv` for details, `.ac-filter`/`.ac-chip`
for forces + the class jump-nav, `.ac-quote` for the description, `.ac-empty` +
a did-you-mean chip row for 404s. No new CSS. Wired into the Help nav dropdown.
The detail page mirrors the in-game `skill` command (`display_skill_full`),
minus per-player state: type, classes/races with learn levels, stat pairing,
quick/standard action, position, save, cooldown, category, forces, description.

Help and skills are **merged** the way the game's `help` does
(`ishar-mud src/dbase/help.c`): a help lookup with no helptab topic falls back
to a skill-name match and redirects to `/skills/<name>/`, and deprecated
`Spell *`-prefixed helptab topics redirect to their live skill page instead of
rendering stale text. **Why.** The game retired per-skill helpfiles for the
dynamic `skill` command; the website only ever parsed `helptab`, so skill-only
topics (Earthquake, Meteor Swarm — issue #51) were simply missing. Reading the
shared DB the game already owns closes that gap with no bridge, and routing
deprecated spell topics to the live data reduces entropy (one source of truth).

**Notes.** Flag-derived fields (quick/standard action, movement) read
`spell_flags` names heuristically and should be spot-checked on prod. Managed
= False models; two harmless read-only field additions (`Force.display_name`,
skill display helpers).

## 2026-07-13 — Deterministic help search ladder (name before alias)

**Decision.** `HelpTab.search` sorts each topic into the single strongest tier
it matches and returns the first non-empty tier: **exact name → exact alias →
name prefix → name substring → alias prefix → alias substring** (all
case-insensitive), name matches ranked above alias matches. This supersedes the
old single substring sweep over every name and alias. **Why.** The old sweep
had no relevance order and over-matched: searching "heal" returned "Score"
because its "Health" alias *contains* (and even prefixes) "heal". Ranking
name-substring above alias-prefix returns the actual `Spell Heal*` topics and
drops Score entirely — verified against the live 563 KB helptab. The ladder
also gives 404s "did you mean" suggestions (stdlib `difflib`) drawn from both
topic names and skill names. Deliberately one tier finer than the original
5-tier sketch, because real data showed a 5-tier ladder still surfaced Score.

## 2026-07-12 — Featured clients (`.ac-link--featured`) and a browser-first clients page

**Decision.** `/clients` now leads with an **In Your Browser** panel — hint
copy naming the HUD's capabilities plus the amber `.ac-cta--accent` "Play in
your browser" — before any downloadable client, and the client grid gains a
**featured** treatment: `.ac-link--featured` (amber-washed card, amber name)
with a `star-fill` icon tile, an accent "Ishar package" pill, and a note
line. Featured status is **data-driven**: `MUDClient.is_featured` +
`MUDClient.featured_note` (migration `clients.0008`, which also flags
**Mudlet** with "install the Ishar package from Mudlet's package
repository" and sorts featured clients first in their category). Both fields
are editable in the admin.

**Why.** The web client is now a first-class way to play (roadmap #6b) and
deserves top billing on the "how to connect" page, and Mudlet ships an
official Ishar package — that's a real support difference the grid of
otherwise-equal cards was hiding. Keeping the flag on the model (not
hardcoding "Mudlet" in the template) means the next specially-supported
client is an admin edit, not a deploy.

## 2026-07-12 — Roadmap #7: the whole public site speaks the console language; the classic layer is retired

**Decision.** The last mile of the facelift. Every remaining public template —
home, error, help (topic + index), world, upgrades, FAQ, get-started, clients,
support, history, events, news, patches (+ latest), who, player profile,
search results, season, login, password, flatpages — is rebuilt on the shared
components: `{% crumb %}` breadcrumbs, `.ac` containers, `.ac-hero` page
headers, `.ac-panel` prose sections, `.ac-rows` record lists (events, patches,
who, upgrades, results), `.ac-quote` for captured game text (help bodies, the
get-started excerpts), `.ac-kv` details, `.ac-note` callouts, `.ac-empty`
empty states, and a shared `.ac-pager` treatment for news/patches paging.
Along the way:

- **The classic layer is gone.** The black `.card`/`.list-group` overrides,
  `.btn-ishar`, `.past-news`, `.nested-list`, and `.remort-upgrade-row` CSS
  are deleted; no template renders Bootstrap cards, list-groups, contextual
  badges, page-link pagination, or dismissible info alerts anymore. Bare
  (classless) form elements now default to console-field styling so
  Django-rendered forms (password change) look native.
- **Dismissible alerts are retired on info pages** — static page copy is not
  a notification; it renders as hero subs, panel prose, or `.ac-note`s.
- **jQuery + DataTables are deleted** (`static/datatables/`,
  `jquery-3.7.1.min.js`) now that `upgrades.html` renders as filterable
  `.ac-rows` (same vanilla-JS filter pattern as leaders).
- **`--ac-immortal` (`#00b7eb`)** joins the token set with an
  `.ac-pill--immortal` variant (player profile); the `.god-player` family
  references it.
- **Component hardening:** anchor CTAs/buttons pin their colors against the
  global `a:link` rule (`a.ac-cta`, `a.ac-btn--*`); `.ac-row__side` wraps its
  pills instead of clipping on phones; `.two-col` gets a column gap.
- **Home is rebuilt as a real front door:** latest news hero + body, the
  pitch, and a Play Now panel with an amber browser-client CTA and host/port
  details (also fixes the long-standing unbalanced `</div>` in the old
  template). The popover on the player profile is replaced with panel-hint
  prose, per the portal decision.

**Why.** This was the point of the green-field mandate: one visual system,
not three. Public pages were the last holdouts of copy-pasted breadcrumbs,
black-outline boxes, and a ~1MB framework tax for one sortable table. The
site now draws every surface from one token + component layer, so a palette
or component change reaches everything.

**Notes.** Verified with the stub-settings render harness (32 page/context
combinations), `node --check` on inline scripts, and headless-Chromium
screenshots at 1280 px and 390 px with `scrollWidth == innerWidth` asserted on
every page (mobile checklist #1). Left to on-prod eyes: real data volumes
(long help bodies, huge topic lists) and the PDF `<object>` embed on phones.

## 2026-07-12 — admin-console.css loads globally

**Decision.** `layout.html` now loads `admin-console.css` on every page,
right after `style.css`; the per-page `{% block includes %}` links are gone.
This supersedes the "load per page via `{% block includes %}`" convention in
the component catalog.

**Why.** With roadmap #7 the console components are the site's language, not
a staff-tooling dialect — every page uses them. One content-hashed, cached
stylesheet is cheaper than per-page include boilerplate, and it removes a
whole class of "forgot the include" bugs on new pages.

## 2026-07-12 — The connect session is a first-class surface: terminal-first phones, collapsible desktop columns

**Decision.** Roadmap #6b. `/connect` is rebuilt as a fully supported product
surface on both form factors, and the HUD is **on by default** (persisted
opt-out via the toggle).

*Phones are terminal-first.* The old stacked layout (topbar pile → tabs →
terminal → panels, game below the fold) is gone. The grid is topbar /
terminal / dock: panels live behind a thumb-reach **bottom dock** (Room, Gear,
Bag, Char, Status, Chat, Who) and open one at a time as a **bottom sheet**
over the terminal — acting from the sheet (an exit tap, a tell prefill)
dismisses it, as does tapping outside; Chat gets an amber unread dot. Panel
sections are single DOM nodes re-parented between their desktop columns and
the sheet on the 768px flip, so the render layer is unchanged. The topbar
collapses to status dot + name + wrapping vitals row; the world line and
gold/TNL group hide (Status carries gold/TNL/bank there). The hotbar is one
horizontally scrollable row; the send button is a 44px icon; all HUD controls
get coarse-pointer sizes and `:focus-visible` rings.

*Desktop is a session dashboard.* Side columns collapse **individually**
(topbar toggles, persisted; pressed = open) so mid-width screens keep a
full-width terminal — below 1200px the left column starts collapsed, and
both-closed is a deliberate "zen" mode. The terminal always takes the
leftover space. **Terminal font size** is user-adjustable (A−/A+, 10–22px,
persisted).

*The shell recedes on this page* (`body.connect-page` via a new layout
`body_class` block): 2.4rem logo, no breadcrumb line, tight content frame,
no footer. The session owns the viewport.

**Why.** The playerbase drives the game from phones and the old HUD was
desktop-first scaffolding — fixed columns that squeezed the terminal below 80
columns on laptops, and a phone layout that buried the game under ~500px of
chrome with 5px tap targets. A MUD client's one non-negotiable is that the
terminal is primary; every mode above (dock/sheet, collapsible columns, zen)
is that principle applied. Defaulting the HUD on makes the flagship
experience the default one now that Season 15's GMCP feeds are live.

**Notes.** Verified with the demo-mode harness (headless Chromium +
Playwright): 1440/1024/390px screenshots across HUD-on/off, sheet open,
columns collapsed; `scrollWidth == viewport` asserted at every size. The
telnet/GMCP bridge internals are deliberately untouched (tracked separately).

## 2026-07-12 — The connect HUD runs on the shared tokens; `--hud-*` shrinks to HUD-domain meanings

**Decision.** Roadmap #6. `hud.css` no longer defines its own copies of the
structural palette — surfaces, borders, text, dim, and accent reference
`--ac-*` directly (the duplicate `--hud-bg/panel/border/text/dim/accent`
aliases are deleted, along with every ad-hoc grey: `#1c1c22`→`--ac-elev`,
`#17171c`→`--ac-elev`, `#000` wells→`--ac-bg`, `#222`→`--ac-border`). The
`--hud-*` set now covers only HUD-domain meanings: the vitals triple aliases
the shared semantics (`--hud-hp: var(--ac-danger)`, `--hud-mp: var(--ac-info)`,
`--hud-mv: var(--ac-ok)` — one red site-wide; the old `#cc3333` hp is gone) and
the flavor colors with no site-wide equivalent get named tokens
(`--hud-gold/-gold-wash/-tgt/-mm/-edge/-event/-moon`). Along the way the HUD
joins the shared conventions: radii from the token scale (`--ac-radius-sm`
panels/tabs/buttons/skills, `--ac-radius` banner, `999px` season pill),
`.hud-btn` aligned with `.ac-btn` (elev surface, `--ac-border-2`, amber
hover, `:focus-visible` outline), amber-tinted borders as `rgba(255,170,119,…)`
per the console idiom, the season-15 banner on `--ac-wash` over `--ac-panel`
instead of hardcoded browns, and the previously missing
`prefers-reduced-motion` guard. Affect/skill category edges use the semantic
tokens (ok/danger/info). Two deliberate true-blacks remain: the terminal
canvas (matches the xterm theme) and the bar-text shadow.

**Why.** The HUD predates E1 and carried a parallel token set with identical
values — pure entropy once the shared base existed. Re-expressing it makes a
palette change a one-line edit that reaches all three visual layers, and the
remaining `--hud-*` names now say something true: "this color means a
HUD-domain thing," not "this is the HUD's copy of the same grey."

## 2026-07-12 — Leaders & Challenges adopt the console language; DataTables retired page-by-page

**Decision.** Roadmap #5. **Leaders** keeps a real table — it is genuinely
column-comparable data — via the new `.ac-tablewrap` / `.ac-table` component:
token-aligned, horizontally scrollable inside its own container (the page
never overflows), uppercase dim sortable headers as real `<button>`s with
state on `th[aria-sort]`, tabular-nums numeric columns, an amber podium for
the top three ranks, and the player's class as a sub-line under the name.
Sorting and the name/class filter are ~40 lines of vanilla JS. There is **no
game-type filter UI**: only one mode is live at a time (Classic in normal
seasons, Hardcore in Fated), so chips for All/Classic/Hardcore/Survival were
pure clutter — the per-type URLs (`/leaders/classic/`, …) stay routable for
whenever that changes. **Challenges**
drops its table entirely: eight-ish weekly kill targets are a checklist, not
a matrix, so they render as `.ac-rows` — constraint meta (party size, level
cap) with icons, an ok "slain" pill + winners when complete, and the new
`.ac-row--done` modifier (ok-green strike-through — done, not dead; the old
red `.challenge-completed` is deleted). Completion tiles double as the
All / Still Standing / Slain filters over the existing URLs, and the
next-cycle time is a live hero pill. **jQuery + DataTables are gone from
both pages**; the vendored assets stay only until `upgrades.html` (roadmap
#7) migrates, then get deleted. `.ac-row:target` (amber wash) is the deep-link
highlight for row anchors.

**Why.** DataTables + jQuery was ~1MB of framework to sort ten players and
search eight mobs, and its chrome (page-length menus, column-visibility,
search builders) never matched either the design language or the data size.
The row treatment tells the truth about challenges — a weekly hit-list players
check off — while `.ac-table` gives the site one honest, token-aligned table
for data that really is tabular. These are also the first *public* surfaces
on the console language, per the green-field mandate.

## 2026-07-12 — Static assets are content-hashed (cache busting)

**Decision.** `{% static %}` URLs carry a content hash
(`style.2aed1762….css`) via `ManifestStaticFilesStorage` — subclassed in
`apps/core/storage.py` as non-strict, with dangling third-party references
(jazzmin's unshipped sourcemaps) left unhashed instead of failing
collectstatic. Consequences for design work: **never rely on a same-name CSS
edit reaching users** (that's now guaranteed by the hash), templates must
reference assets through `{% static %}` (or `{% bi %}`), and load-bearing
presentation must not live only in a stylesheet a stale cache could hold —
the shell's logo keeps a `height` attribute fallback for exactly that reason.

**Why.** Round 2 shipped new templates whose logo sizing lived only in
`style.css`; phones holding the cached old sheet rendered a full-size logo
(and blue oversized breadcrumbs) — new markup styled by old CSS. With hashed
filenames a stylesheet change changes its URL, so templates and styles always
arrive as a matched set.

## 2026-07-12 — Mobile friendliness is a gating requirement (with a checklist)

**Decision.** Every shipped surface must pass this checklist at a true 390px
viewport before it lands — it is a release gate, not an aspiration:

1. **No horizontal overflow** — `document.scrollWidth == viewport width`.
2. **Form fields ≥ 16px** (`1rem`) — sub-16px inputs make iOS Safari zoom-jump
   on focus, the single most jarring mobile failure.
3. **Comfortable tap targets on touch** — `@media (pointer: coarse)` bumps
   `.ac-btn` / `.ac-chip` / `.ac-copy` padding; new interactive components must
   join that block.
4. **No hover-only affordances, no sticky lifts** — anything conveyed on hover
   must also be visible statically, and hover `transform`s are suppressed under
   `@media (hover: none)` so a tap doesn't leave a component stuck mid-"lift"
   (`.icon-link-hover` included).
5. **Shell rows stack, never squeeze** — multi-column rows (footer, season bar)
   use `col-12 col-sm`-style stacking at phone width; columns must never
   compress until words wrap letter-by-letter.
6. **Compact chrome at `<576px`** — heroes, panels, and the logo shrink;
   vertical space on a phone is content space.
7. **Verification includes phone proof** — full-page screenshots at 390px plus
   the scrollWidth assertion (the headless-Chromium/Playwright harness), and
   when the owner reports feel-jank on a real device, that report wins over a
   passing screenshot.

**Why.** The playerbase and the developer drive the game from phones; this has
always been principle #7, but round 2 of the facelift still shipped
desktop-first regressions (iOS focus zoom, squeezed footer columns, sticky
hover transforms). A vibe is not a gate; a checklist is. This entry supersedes
"mobile-first" as prose — cite the numbered items in review.

## 2026-07-12 — The global shell moves to the console surfaces

**Decision.** The frame every page sits in — body, navbar, breadcrumb,
messages, `#content`, footer — now uses the layered-grey token surfaces:
`body` on `--ac-bg`, panels via the new `.shell-panel` (panel bg, hairline
border, `--ac-radius`), dropdown menus via `.shell-menu` (elev bg). Amber is
restrained to brand: nav text/icons, a 2px amber bottom edge on the navbar,
headings. Breadcrumbs become a quiet page-title line (no box; h2-sized crumbs
downsized by CSS so untouched templates inherit the fix). The logo slims to
8rem (5.5rem on phones). The heavy black + `.border-ishar` outline boxes are no
longer part of the shell — they live on only inside untouched page content, and
`.border-ishar` remains defined for them.

**Why.** The shell is the highest-leverage surface (every page, every visit).
Nesting the console pages inside a black+amber frame produced two competing
visual systems on one screen; one quiet frame lets both console surfaces and
classic content read well while pages migrate. Icons also converge on amber
(nav/breadcrumb) and dim (footer), replacing the blue/amber mishmash.

## 2026-07-12 — Portal adopts the console language; popovers retired there

**Decision.** `/portal` is rebuilt: hero (account, created, counts, essence +
privacy pills), gated tool grids using the new `.ac-link` navigation card,
characters as `.ac-rows` (immortals get an info pill and recede to a phrase;
mortals show class/race/alignment and nonzero lifetime stats as icon+number
meta), essence as `.ac-tile`s, upgrades as `.ac-kv`, and the private-profile
toggle as an `.ac-switch` whose result renders in an `.ac-note` via
`textContent` (the old `innerHTML` write is gone). Bootstrap tooltip/popover
help-icons are replaced by `.ac-panel__hint` prose with links — fewer JS
behaviors, better on phones.

**Why.** The portal is the account hub and the template other pages copy; it
was the largest remaining pile of pasted list-group/details markup.

## 2026-07-12 — Live style guide at /styleguide (Eternal+)

**Decision.** A staff-only page (`apps/core/views/styleguide.py`, linked from
the Portal dropdown and portal grid) renders every token and component live.
Page-specific demo CSS stays in the template's `<style>` block, not the shared
layer.

**Why.** The component set is now large enough that a copy-paste reference and
one-glance regression check pays for itself.

## 2026-07-12 — Roadmap #3 (Processes) is closed as not-a-surface

**Decision.** The "Processes" staff pages live in Django admin (jazzmin), not
in this site's template layer, and the admin's own notes mark its actions as
container-model relics (the Deploy Console replaced the actionable part).
There is nothing to facelift; removing the app entirely is tracked as game-repo
follow-up cleanup, not design work.

**Why.** Honest roadmap: a facelift line item that would restyle a dead surface
is entropy, not progress.

## 2026-07-11 — E1: shared tokens live in style.css

**Decision.** The `--ac-*` design tokens (plus `--ishar-color`) are defined once
in the `:root` block of `apps/core/static/css/style.css`, which every page loads
via `layout.html`. `admin-console.css` (and any future per-page stylesheet) is a
pure component layer that references those tokens without redefining them.
`--ac-warn-wash` was added to complete the wash set.

**Why.** One definition site means a palette change is a one-line edit, and any
page — public or staff — can adopt console components without a token import
dance. A separate `tokens.css` would add an HTTP request for a ~40-line block
that the global stylesheet can carry for free.

## 2026-07-11 — E2: shared markup via the `ishar` template tag library

**Decision.** Repeating markup is consolidated in
`apps/core/templatetags/ishar.py` (`{% load ishar %}`) plus partials under
`apps/core/templates/partials/`. First tags: `{% bi name css label %}` for
sprite icons (decorative by default, `role="img"` when labeled; output built
with `format_html` so labels are escaped) and `{% crumb label icon urlname
anchor active %}` for breadcrumb items. New/touched templates must use these
instead of pasting SVG/breadcrumb boilerplate; mass adoption across old
templates happens as each page is facelifted.

**Why.** The site had no partials or template tags — every icon and crumb was
copy-pasted. A tag is one place to fix accessibility, escaping, and markup.

## 2026-07-11 — Admin list views are row stacks, not data tables

**Decision.** Staff-tooling list surfaces use the `.ac-rows` / `.ac-row`
component — a bordered stack of wrapping flex rows (icon tile, main
title+meta, right-aligned status/actions) — rather than `<table>` markup.
Tables remain appropriate for genuinely tabular, column-comparable data
(leaders, challenges).

**Why.** Mobile-first is non-negotiable: tables force horizontal scrolling at
phone widths, while flex rows wrap gracefully. A triage list is a list of
records with actions, not a matrix — rows are the honest structure.

## 2026-07-11 — Status pills replace Bootstrap contextual badges on admin surfaces

**Decision.** Admin/staff surfaces render status as `.ac-pill` with semantic
modifiers, driven by a `status_pill` property on the model (e.g.
`Feedback.status_pill` → `ok/info/warn/danger/accent/muted`), returned alongside
`status_css` in action JSON so JS swaps `textContent` + `className`. Bootstrap
`text-bg-*` badges remain only on untouched classic pages until each is
facelifted.

**Why.** One status vocabulary on console surfaces; the color map stays on the
model (data-driven), the pill styling stays in the component layer.

## 2026-07-11 — Feedback triage adopts the Admin Console language

**Decision.** `/feedback` (dashboard + detail) is rebuilt as surface #2 of the
facelift: `ac-hero` with a live unacked pill, `ac-tile` KPI tiles that double as
filters (`--active` marks the applied one, zero counts render `--muted`),
`ac-chip` filter bar, `.ac-rows` report list, `ac-timeline` for comments
(system entries recede: dashed, dim, italic), `ac-kv` details, `ac-btn` action
panel, and `ac-quote` — monospace-on-deepest-surface — for verbatim report
bodies (they're captured game text; the terminal feel is deliberate).

**Why.** Highest-traffic staff surface after deploy; it exercised and hardened
the component set (tiles, chips, rows, timeline) the rest of the site will use.

## 2026-07-11 — Treat ishar-web as green field

**Decision.** Design and refactor as if this were a green-field project: **no
concern with breakage or comms — optimal, unhandcuffed design.** Where a cleaner
design exists, rebuild rather than patch; don't preserve a pattern purely for
backward compatibility. This supersedes prior compatibility hedging, including
the "public shell keeps the amber-border identity *for recognizability*"
framing — the amber-border look stays only where it's genuinely the best design,
not because changing it would break continuity.

**Why.** The audience is ~10–11 known players plus the developer; the impact zone
is tiny, there are no external consumers, and no migration window to protect.
Under those conditions, caution about change is pure drag on entropy reduction.
The mandate is to converge the site's three ad-hoc visual layers into one
coherent system, page by page, without hedging.

**Notes.** "No concern with breakage" means no concern about *changing* things —
not a license to ship broken, ugly, or inaccessible UI. Correctness, taste, and
the verification bar (see `CLAUDE.md`) still hold. The facelift roadmap in
`README.md` now covers the whole site, public pages included, not just staff
tooling.

## 2026-07-11 — Establish the design system + Admin Console language

**Decision.** Stand up `docs/design/` as the living source of truth (this doc,
`tokens.md`, `components.md`, `README.md`), and adopt the **Admin Console**
visual language (`apps/core/static/css/admin-console.css`) as the reference for
staff/admin tooling. The deploy console (`/portal/deploy`) is its first
implementation.

**Why.** The site had grown three ad-hoc visual layers and no written
conventions; a facelift needs a shared vocabulary or it fragments further.

**Notes.** Staff tooling gets the richer layered-grey console look; the public
shell currently keeps the amber-border look. Both share one token/semantic set.
Per the green-field decision above, the amber-border identity is kept only where
it's the best design — public pages are in scope for the same convergence.
Roadmap and enablers in `README.md`.

## 2026-07-11 — Dark-only, forced

**Decision.** The site is dark-only (`<html data-bs-theme="dark">`); no light
theme, no toggle. **Why.** It's the established identity and the game's own
aesthetic; a second theme doubles the surface area for no clear benefit.

## 2026-07-11 — Single amber accent, used sparingly

**Decision.** `#fa7` (`--ishar-color` / `--ac-accent`) is the only brand accent.
Reserve it for brand, focus, primary/live state, and headers — not large fills.
**Why.** One disciplined accent keeps hierarchy legible; spreading amber
everywhere flattens it.

## 2026-07-11 — Fixed semantic color meanings

**Decision.** ok=green `#4cbb17`, info=blue `#4a86cf`, warn=orange `#f80`,
danger=red (`#d64b4b` console / `#d02b2b` classic), immortal=cyan `#00b7eb`.
Same meaning on every surface; never decorative. **Why.** Predictable status
reading across the whole app.

## 2026-07-11 — Bootstrap Icons via the SVG sprite

**Decision.** Prefer `<svg class="bi"><use href="…bootstrap-icons.svg#name">`
over the icon-font classes. **Why.** Inherits `currentColor`, scales cleanly,
and matches the dominant existing pattern.

## 2026-07-11 — No new frontend libraries; self-host

**Decision.** Ship only Bootstrap 5.3.8 + Bootstrap Icons 1.13.1 (self-hosted)
plus small vanilla JS. No new framework, CDN dependency, or web font without a
decision entry. **Why.** Keeps the site fast, offline-buildable, and simple for
a solo maintainer.

## 2026-07-11 — Motion is optional; reduced-motion always honored

**Decision.** Every transition/animation is wrapped by
`@media (prefers-reduced-motion: reduce)`; no motion is load-bearing. **Why.**
Accessibility and taste — the UI must be fully usable and calm without motion.

## 2026-07-11 — JS updates via textContent, not innerHTML

**Decision.** Data-derived DOM updates use `textContent` (and class swaps), never
`innerHTML`. Status pills carry their dot as a `::before` so labels can be
swapped safely. **Why.** Removes an XSS foot-gun class and keeps updates cheap.

## 2026-07-13 — Data visualization: single-hue server-rendered bars

**Decision.** Charts on staff surfaces are server-rendered `.ac-bars` —
single-series horizontal magnitude bars, one hue per group (`--ac-info`
default, amber only as a deliberate second group), widths computed
server-side, values as text-token labels at the tip, always accompanied by
the exact numbers (inline or a paired `.ac-table`). No charting library, no
canvas, no client-side rendering. **Why.** The site's no-new-frontend-library
rule already forbids chart libs; single-hue bars with direct labels are the
one chart form that stays honest at this data scale (~10 players, ~14
seasons), works at phone width, needs no legend, and degrades to nothing —
the numbers are always present as text. Color encodes nothing per-row
(identity is the label), so colorblindness cannot cost information.

## 2026-07-15 — Log viewer: severity-tinted stream + wrapping segmented control

**Decision.** The staff log viewer (`/portal/logs/`, Eternal+) renders logs as a
severity-colored monospace stream (`.ac-log` / `.ac-log__line--{error,warn,info,
debug,log}`) inside an `.ac-console__body`, driven by a server-side parser that
classifies each line's level/tag/timestamp. Level is set only from an **explicit
token** (`ERROR`, `[WARN]`, `BUG:`, `SYSERR:` …), never guessed from prose;
indented lines are treated as continuations of the entry above. The blue-green
**live color is highlighted** (a `.ac-live-dot` on the toggle + a `LIVE: <color>`
hero pill) while **both colors stay viewable**. Added two reusable pieces:
`.ac-seg--wrap` (a block-level, wrapping segmented control — the base `.ac-seg`
is `inline-flex` and sizes to content, so a 3+ item control overflows a phone;
the wrap variant is width-constrained and wraps) and `.ac-subrow` (an inline
label + control row). **Why.** Severity tint + parsed facets make a 5000-line
tail scannable on a phone; token-only level classification avoids false-positive
coloring; the wrapping seg fixes an overflow the 2-item deploy console never hit.
Also guarded `.ac-empty[hidden]` / `.ac-filter[hidden]` — both set `display`,
which defeats a plain `el.hidden = true` (same gotcha already noted for
`.hud-btn`), and the viewer toggles them from JS.

**Architecture note (cross-repo).** The web container can't see the per-color log
volumes, run docker, or read the proxy's live color, so the viewer reads through
**read-only** `log-status` / `log-tail` actions added to the host agent
(`ishar-mud` `scripts/deploy-agent.py`) — the same allowlisted, argv-exec'd
boundary as the deploy button (see `ishar-mud/docs/infrastructure/deploy_agent.md`).

## 2026-07-15 — Patch Notes web surface (distinct from front-page News)

**Decision.** The game's in-game `news` command (the `patch_notes` system) gets a
web face — a public viewer (`/patch-notes/`) and an Eternal+ editor/publisher
(`/patch-notes/console/`) — built in a new `apps/patchnotes` app in the console
`.ac-*` language. It is kept **separate** from the existing front-page **News**
(`apps/news`), which stays as-is: front-page announcements are a different use
case (a News redesign is deferred). To avoid two things called "News," the game
system is labeled **"Patch Notes"** everywhere on the web (its real identity).
**Why.** Green-field entropy control cuts both ways — these are genuinely two
concepts (site announcements vs. game patch notes with per-account read state),
so we name them apart rather than force a merge.

**Bridge.** Reads and per-account read state (`account_patch_notes_read`) are
direct on the shared DB. Publishing writes `patch_notes` state directly (note is
live on the site instantly) and enqueues one `patch_notes_sync_queue` row the
game drains to post the Discord announcement — the web container holds no
webhooks. This mirrors the feedback side-effect-replay outbox; contract in
`ishar-mud/docs/patch_notes_web_contract.md`.

**Body rendering.** Note bodies use the game's markdown subset (`## head`,
`- bullet`, `**bold**`). Server-side `apps/patchnotes/markdown.py` escapes then
emits that subset (safer than the News page's `autoescape off`); the editor's
live preview builds the same DOM client-side with `textContent` only — no
`innerHTML`, honoring the XSS rule above.

## 2026-07-15 — Web client HUD overhaul: occupants, target-aware abilities, action menus

**Decision.** The `/connect` HUD (`apps/connect`) is reworked to consume the
game feeds it was ignoring and to lead — not trail — the Mudlet package, on
desktop and phone alike. Concretely:

- **Occupants (`Room.Occupants`).** A new left-column panel lists the room's
  targetable persons, colored by `hostile_hint` (hostile = danger red, friendly
  = ok green, neutral = grey border), corpses (`is_dead`) greyed and
  non-targetable. Every occupant carries a server-computed `handle`
  (`"N.keyword"`) that round-trips through the game's own parser, so a right-
  click / tap opens an action menu — Look / Consider / **Attack** (`kill
  <handle>`), plus Tell/Follow/Group for players — and a room-level **List
  wares** (`list`). Mudlet has none of this.
- **Default targets → target-aware casting.** An occupant can be set as the
  default **⚔ hostile** or **✚ beneficial** target (shown as chips). The hotbar
  and Abilities browser then route by each ability's `target_type`: offensive
  spells append the hostile handle, defensive the beneficial one, self/area
  none. Targets self-clear when the occupant leaves the room.
- **Abilities: bounded, not a wall.** An immortal's `Char.Skills` is 400+ rows;
  the old flat hotbar rendered *all* of them and buried the screen. Now a
  **bounded quick-bar** (favorites, else a capped default of usable damage/heal,
  hard-capped) sits above the input, and a scroll-bounded **Abilities** browser
  tab (search + type chips + "usable only", pin-to-quickbar stars, cooldown/
  mana/position greying) holds the full list without ever growing the layout.
- **Action menus (mouse + touch).** Inventory/equipment/occupant rows open a
  single popover menu (`#hud-menu`, built with `textContent` only) with type-
  aware verbs (wear/wield/quaff/recite/…, open/close, put-into-container, drop,
  sacrifice, remove). Tap-to-open works where Mudlet's right-click can't.
- **Collapsible panels + component pouch.** Every side panel collapses (state
  persisted); the Inventory **Components** sub-section defaults collapsed and
  each component is **click-to-withdraw** (`get <comp> pouch`).
- **Compass rose.** Pinned bottom-left on desktop (near the input, in its own
  flex footer below a scrolling panel stack); on phones a **translucent tap-to-
  move overlay** floats over the top of the terminal (dismissible via a toggle)
  so a thumb can move without hiding the view.

**Why.** The feeds already existed; the client was the gap. Reducing entropy
here meant *consuming* `Room.Occupants` and `target_type` rather than inventing
UI, and bounding the one surface (skills) that scaled with an immortal's grant.

**Discipline.** No new libraries. Every data-derived node is built by an `el()`
helper that only ever sets `textContent`/attributes — no `innerHTML` anywhere in
`hud.js`. Every command a widget builds passes a single `safeCmd()` guard
(strips newlines/control chars) before send, so a hostile mob name or player
title can't smuggle a second command. Colors are `--ac-*` / `--hud-*` tokens;
motion is under `prefers-reduced-motion`; touch targets ≥44px. Panel header is a
container with a separate toggle button (never a button nested in a button).

**Cross-repo.** Two additive, backward-compatible game-side fields: `Char.Inventory`
`components[]` now emits `keywords` (ishar-mud #1792, mirroring `items[]`) so
click-to-withdraw builds a real target; and `Room.Occupants` now emits
`is_shopkeeper` (ishar-mud #1794, = the mob handles the `list` command) so the
"List wares" action and shop marker key off real metadata instead of a no-op on
every mob. The client degrades gracefully when either field is absent, so it
works before and after those deploy.

**Disposition-aware casting.** The per-occupant "Cast …" menu is filtered by
`hostile_hint`: an allied (friendly) target offers only beneficial (defensive)
spells, everyone else only offensive — you can't accidentally buff an enemy or
blast an ally from the menu. The default ⚔/✚ targets and target-aware hotbar
routing are unchanged.

**Verification.** Template compiles; `node --check` on `hud.js` and the inline
script; the real `hud.js` driven in headless Chromium via `/connect?demo=1` with
expanded demo feeds (occupants, 90-skill list, pouched components) — desktop +
phone, including an open context menu and a scripted end-to-end pass proving
single-dispatch (`kill 1.thug` once), target-aware casting (`cast 'fireball'
1.thug`), and pouch withdraw (`get sulfur.pinch pouch`). Not exercised against
the live game — the owner's on-prod test still owns that.

---

## Open decisions / to record when made

- ~~**Live styleguide page**~~ — built (`/styleguide`, Eternal+; see entry above).
- ~~**Public-shell facelift**~~ — resolved by roadmap #4–#7: the console
  surfaces are the whole site's language now; the amber-border look survives
  only as brand accents (navbar edge, hero edges), not as panel chrome.

## 2026-07-16 — HUD combat layer: group pane, follower orders, target-of-target

**Decision.** The HUD consumes the GMCP 11.2.0 relationship/combat fields
(ishar-mud #1808 — occupant `position`/`is_loyal_follower`/`is_my_follower`/
`fighting_you`/`is_your_target`/`fighting`; Group.Update combat fields +
`allies`) and turns them into a combat layer:

- **Group panel** (`#panel-group`, left column between Character and
  Occupants; `person-hearts` dock tab on phones). Members and charmed
  **Allies** with mini hp/mp/mv bars + an hp% readout, a red **TANK** badge,
  a threat chip (`T:ours/tank`, tinted by the server-computed `threat_level`
  low/warn/high — the balance thresholds stay game-side), who they're
  fighting, their posture, and an "away" chip when out of the room. The old
  read-only Group sub-section of the Status tab is **removed** — one home.
- **Group rows share the occupant menu.** A member/ally in your room is
  matched to its `Room.Occupants` entry (players by name, allies by
  loyal-follower short_desc) and the row opens `occupantActions()` — heals,
  wake, yank, orders, targets — one menu system, no drift. Out-of-room
  members degrade to `Tell…`; the self row gets no menu.
- **Occupant menu grows relationship verbs**, all server-revalidated plain
  commands: **Order attack** (below Attack, on living non-friendlies when a
  loyal follower is present; sends `order followers kill <keyword>` — bare
  keyword, since followers resolve ordinals from their own perspective),
  **Wake** (friendly + sleeping), **Yank to feet** (my follower + seated),
  and **Order: stand/rest/sleep** on loyal followers (current posture and
  sleeping-can't-hear cases omitted). Occupant rows annotate posture
  (italic, dim), loyalty (green ⚑) and fight edges ("⚔ you" red / "⚔ kw").
- **Target-of-target** rides the vitals bar next to the Foe bar: "◎ on you"
  when your target swings at you, "◎ tank: <name>" when someone else holds
  it — derived entirely from the occupants combat graph, so it needs no new
  feed and updates when edges change.

**Why.** The engine already computed tanking and threat for the in-game
`group` command; the feeds just didn't carry them. Deriving encounter/
target-of-target views client-side from one combat graph (occupants) rather
than adding bespoke feeds keeps the GMCP surface small and every client —
web, Mudlet, player scripts — equally capable (`ishar-mud`
`docs/gmcp_feeds.md` is the payload contract).

**Discipline.** Unchanged: `el()`/textContent only, every command through
`safeCmd()`, tokens for all colors, ≥44px touch targets, no new libraries.
All new fields are optional — the HUD renders identically against a pre-11.2
server, the new menu options simply don't appear.

**Adversarial review adjustments (same change set).** The four-reviewer pass
(exploit / code-quality / architecture / player-experience, findings on
ishar-mud #1808) reshaped the menu and readouts before ship: state-contingent
verbs (Wake, Yank, posture orders) moved *above* the cast list — they exist
because of the target's current posture, so they outrank evergreen casts —
and ally menus cap casts at 4; **Attack on an ally moved to dead last**,
never adjacent to Wake/Yank/heals (misclick hazard on phones); "Order
attack" is suppressed when the only loyal follower present is asleep (the
order would be heard by no one) and labels itself "(any thug)" when
duplicate keywords make the bare-keyword command ambiguous; the group hp%
readout triage-tints with the game's condition-color breakpoints (coarsened
to three tiers) instead of flat red; rows with no actions to offer — your
own, and allies out of your room — drop their menu affordances; Wake/Yank
key off the relationship fields rather than the friendly hint (an
un-grouped player following you reads "neutral" but is exactly who yank is
for);
and the vitals bar gains a "⚠ N on you" attacker tally so multi-combatant
pressure is a number, not a count-the-red-tags exercise. Feed-side renames
ride along: the group feed's opponent field is `fighting_name` (display
name, redacted to "someone" when the recipient couldn't see them) — distinct
on purpose from the occupants feed's `fighting` handle.

---

## 2026-07-16 — HUD equipment/inventory rows: one line, dot condition, collapsed packs, auto-stack

**Decision.** The equipment and inventory rows are rebuilt around a single
class, **`.item-row`** (renamed from `.row`), and four rules:

- **One nowrap line per item.** The row is `display:flex; flex-wrap:nowrap`;
  `.row-name` carries `min-width:0` so it ellipsizes instead of forcing wraps.
- **Condition is a colour dot, not a word.** `conditionNode` → `conditionDot`:
  a single `.cond-dot` (● ok/mid/low, same breakpoints as the group hp tint),
  with the exact "N% — pristine/worn/…" in the `title`. It no longer consumes
  a whole line.
- **The ⋯ actions button and container glyph stay inline** (they were only ever
  wrapping because of the bug below), and a closed/locked container shows a
  `.row-glyph` (🔒/📦) instead of an expand affordance.
- **Worn/carried containers start collapsed.** An open container gets a
  `.row-caret` (`data-expand`, keyed by vnum, persisted in
  `ishar.itemsExpanded`); its contents (`.row-list.sub`) render only when
  expanded. Opening your bag no longer dumps its whole contents into the view.
- **Identical stackables auto-fold to `×N`.** The game emits duplicate rows
  rather than a count (two "a glyph of teleportation"); `groupStackables`
  merges same name+type+condition into one row with a summed count. Worn gear
  is never stacked (slots are distinct); containers are never merged.

**Why.** The visible symptom — every cell (slot, name, condition, ⋯, glyph)
stacked onto its own line, packs force-expanded — was a **class-name
collision**: the HUD's `.row` is also **Bootstrap's grid `.row`**, loaded
globally on every page, whose `.row > * { width:100%; flex-shrink:0 }` and
`flex-wrap:wrap` forced each child to a full-width line. Renaming to
`.item-row` escapes the grid entirely (the correct green-field fix, not a
`!important` patch). The remaining three changes are the density win the
collision was hiding: a 30-year item list on a phone wants a colour tick, an
inline menu handle, and bags you open on purpose — not a three-line block per
item.

**Notes.** Discipline unchanged: `el()`/textContent only, tokens for every
colour (`--ac-ok`/`--hud-edge`/`--ac-danger` for the dot), ≥44px touch targets
(the caret gets a full-row-height tap zone without widening the lead column).
Condition detail now lives in the `title`/Examine rather than on-screen text —
an accepted trade for the tiny known audience, consistent with the game's own
condition-colour language. Verify with `/connect?demo=1` (the demo feed now
carries duplicate rows and a multi-item pack to exercise stacking + expand).

---

## 2026-07-17 — HUD hunger/thirst indicators ride the HP and MV bars

**Decision.** Hunger and thirst surface as a **small state-tinted icon at the
end of the HP bar (food, Bootstrap Icons `apple`) and the MV bar (thirst,
`droplet-fill`)** — not a new stacked row, not a word. The tint is the only
signal that changes: **dim/muted** while the reserve is healthy, **amber**
(`--hud-edge`) once it runs low, **red** (`--ac-danger`, with a
reduced-motion-gated pulse) when the game would warn you're "very
hungry/thirsty". The exact percentage + word live in the `title`/`aria-label`.

**Why the HP and MV bars specifically.** In the game hunger/thirst is
**pool-based, not a DikuMUD 0–24 counter**: eating refills the **HP-regen
pool**, drinking the **move-regen pool**, and `score`'s hunger/thirst warnings
read exactly those two pools (`get_pool(pc,HITP)` vs `PHPT`,
`get_pool(pc,MOVP)` vs `PMPT`; `MAX_POOL = PERM_PTS*3`). So food *is* the HP
bar's reserve and water *is* the MV bar's — pinning the icon to that bar is
mechanically true, not decorative. The state thresholds mirror `score`: `≤16%`
of the pool (game's `<PHPT/2`) is crit, `≤33%` (`<=PHPT`) is low.

**Data.** Two new optional `Char.Vitals` fields, `food` and `water`
(0–100 percent of the max reserve), added game-side (ishar-mud#1824). The game
**omits them when hunger/thirst doesn't apply** (immortals / any "unlimited"
reserve), so the indicator is simply absent rather than pinned full. They ride
the per-prompt vitals because the reserves drain continuously as you regen; the
client folds them into the existing `updateVitals` hot path (in-place
`data-state`/`title` swaps, no extra re-render) with presence tracked in
`vitalsShape`.

**Convention set: client-side Bootstrap Icons via `biSvg()`.** The HUD chrome
already uses Bootstrap Icons through `{% bi %}` server-side; the vitals are
client-rendered, so a small `biSvg(name, cls)` helper (mirroring the
game-icons `iconSvg()`) now builds `<use>` refs into the self-hosted
`bootstrap-icons.svg` sprite, fed a `biUrl` init option. Game-icons stays the
language for skills/abilities; Bootstrap Icons for HUD status chrome — no new
dependency, no sprite surgery. Reach for `biSvg()` for future HUD status glyphs
rather than adding one-off symbols to the game-icons subset.

**Notes.** Discipline unchanged: `el()`/`textContent` only, every colour from a
token, motion gated behind `prefers-reduced-motion`, and the icon sits inside
the existing bar's row (no new tap target). Verify with `/connect?demo=1`
(the demo feed now carries `food`/`water` so both a low and a crit state show).

## 2026-07-17 — Room panel carries the ground: items, corpses, harvest nodes

**Context.** The Room (occupants) panel listed only persons. Everything else a
player interacts with in a room — the corpse they just made, dropped items,
ground containers, harvest nodes — was invisible to the HUD, and the item
menus over-offered verbs: **Sacrifice on every carried item** (the command only
accepts a corpse on the ground, so it could never succeed), no verb for tomes
(`use` learns them) or decks (`draw`).

**Decision.** The Room panel is the room's **whole interaction surface**: the
persons list, then **On the ground** (Room.Contents items), then **Nodes** —
one panel, one mental model, nearest the input. Ground rows reuse the
inventory row language (`.item-row`, `row-name`, `×N` tags, `⋯` menu, the
`row-caret` expand pattern) rather than inventing a parallel one:

- **Corpses** lead with a red `☠`, show a tier-colored `⛏ rN` chip when
  harvestable, and fold their loot behind the standard caret (a dim "N inside"
  count keeps it glanceable). Menu: Look · Loot all · Harvest (rank-gated) ·
  Sacrifice (danger-styled, dead last; deliberately **no confirm** — the game
  offers none, and sacrificing spills a corpse's contents onto the ground
  rather than destroying them, so a mis-tap costs only the body). Menus
  opened *from* a menu item's `fn` now work generally: the parent closes
  before the action runs (this fixes the latent icon-picker-from-menu
  ordering bug and enables future confirm flows should one ever be needed).
- **Ground containers** must be **opened before contents show** — the feed
  itself only carries open-container contents (what `look in` reveals), so the
  panel can't leak traps or closed contents by construction. Open-container
  loot rows are tap-to-take (`get X from <handle>`), the corpse-looting hot
  path on phones.
- **Nodes** lead with an accent `✦` and the same `⛏ rN` chip; Harvest is
  **enabled/disabled by a client-side join** against `Char.Professions`
  (has the profession + `rank + 5 ≥ required`, mirroring the game's
  `harvest_rank_allows`), tier-colored with the standard `.tier-*` buckets.
- **Menu rows can now be `disabled`** (inert, dim, no hover): a gate you don't
  meet renders as a visible requirement ("Harvest (r41) — rank too low")
  instead of silently missing — the menu teaches.
- **Verb map fixes:** `tome → Use` (learn), `deck → Draw`; **Sacrifice removed
  from carried-item menus** — it lives only on ground corpses (and the game
  command itself was re-scoped to room-only resolution, ishar-mud#1827, so a
  handle tap can never resolve to a carried corpse). A locked ground
  container shows an inert "Locked" row instead of a dead Open action.
- **One body, one row:** slain occupants stay in the Room.Occupants feed
  (they hold parser ordinal slots) but are no longer rendered — the ground
  corpse row is the single representation of a body, so the post-kill moment
  shows one actionable row instead of a dead person row + a corpse row.

**Data.** New per-viewer GMCP feed `Room.Contents` (ishar-mud#1827,
contract 11.5.0): items with server-computed `"N.dotted.keywords"` handles
(exact-instance targeting for duplicate corpses), `no_take` scenery flag,
corpse `harvest` standing, and the active node list with `required_rank`
(exactly what `look` reveals — nothing more). Targeting rule: objects use the
handle; **nodes use a single bare keyword token** (the game matches node
keywords exactly, not via the object parser).

**Notes.** Row count in the header becomes persons+items+nodes ("Room (18)").
Empty state is "Nothing else here." only when all three lists are empty.
Discipline unchanged: `el()`/`textContent`, tokens only, no new tap-target
patterns. Verify with the demo feed (corpse with loot, locked chest, scenery
fountain, three nodes across the tier spread).

## 2026-07-19 — HUD night-sky strip: fixed comet + four moons, detail on hover

**Problem.** The world bar printed each visible moon inline as `icon Name
(phase)`, so its width jumped every time a moon rose or set — motion in a bar
players glance at mid-combat — and each moon carried only a name and phase where
`look sky` also gives sky position and luminosity.

**Decision.** Render a fixed five-slot strip (`.v-moons`): Saorin (the wandering
comet) then the four moons in celestial order (Shavar, Tregalien, Fandaro,
Chenchir). Slots are always present, so the bar never reflows:

- An **up** moon shows its phase glyph (`○◔◑◕●…`) tinted to the game's `@c`
  colour; a **down** moon is an unlit disc (`--hud-moon-down`); **Saorin** is a
  stub with no feed data yet and holds its slot as an unlit comet (`☄`).
- **Detail moves to the native `title` tooltip**: `Name — phase`, then
  `position · luminosity` — the same descriptors `look sky` prints.

**Data.** Game.Time `moons[]` gains `position` + `light` per moon (ishar-mud
#1843, GMCP contract 11.7.0). The feed still carries only above-horizon moons
(a normal player's `look sky`), so a down moon's phase is never revealed — the
client fills the missing slots itself from the fixed four-moon set (keyed by
`id`). Saorin data is deferred; the comet is inert today.

**Notes.** Phase glyphs stay Unicode (Bootstrap Icons has no partial phases);
the comet is `☄`. Discipline unchanged: `el()`/`textContent`, tokens only,
motion-free. Verified with the demo feed plus a self-contained CSS preview
(up/down mix, all-phases legibility, nothing-up, 390px).

## 2026-07-19 — Achievements: a second-tier overlay app, never prime real estate

**Problem.** Achievements had no HUD surface at all — the last progression
system visible only by typing `achievement` into the terminal. But achievements
are deliberately not first-class in Ishar: giving them a topbar slot or a
persistent panel would overweight them, while burying them as a sub-tab inside
the Character overlay would create the HUD's first nested-overlay pattern and
break the "one registry, one door-style" extension model.

**Decision.** Achievements are a standard overlay app — micro-menu chip
(`bi-award`; `bi-trophy` stays Season's), dock button ("Awards"), `Ctrl+H` — and
nothing more. Placement expresses tier: apps in the registry are already
second-tier by construction (hidden until their feed has data, zero screen cost
until opened). Two quiet affordances acknowledge where players will look for
it: a row at the foot of the Character overlay (points · earned count, opens
the app) and the standard unread dot on the launcher when the feed changes
while closed — no toast, because the game text already announces earns with a
bell; the HUD must not say it louder.

**Data.** Char.Achievements (ishar-mud #1847, GMCP contract 11.9.0) is
self-contained — points + per-viewer visible rows with completion stamps, live
per-criterion `{label, met}`, and server-resolved reward labels. Unlike quests
there is no HTTP catalog: the whole catalog is ~20 rows, hidden-masking is
server-side, and a self-contained feed serves Mudlet identically. Grouped
("AccountGrouped") criteria render as separate chip lines per group — groups
are conjunctive bundles one character must satisfy whole, never alternatives.

**Notes.** Rows render in the feed's (= in-game command's) category order;
`.achv-*` chips reuse the season pill geometry; done rows are quiet green.
Discipline unchanged: `el()`/`textContent`, tokens only, motion-free. Verified
with the demo feed (done/undone/hidden-earned/grouped mix) at desktop and
390px.

## 2026-07-26 — Player profile inspect layer: kit paperdoll, standing bars, ledger

**Problem.** The profile page stopped at prose details and six trainable
stats while the shared DB already held the character's whole material life —
worn equipment (`player_objects`, refreshed by the ~5-minute autosave),
enchants, object mods, lifetime `player_stats` totals. Nothing on the web
showed a character's kit or where they stand against the playerbase, for
players or for staff triaging balance questions.

**Decision.** Three new panels on `player.html`, gated to an "inspect layer":
the profile's owning account and Eternal+ staff, until the feature is promoted
to public (isharmud/ishar-web#176 tracks the promotion call). Within the gate:

- **Kit** — a paperdoll as a slot-tile grid (`.ac-doll`), head→feet with held
  items in their worn position (the same presentation order as the HUD's
  recipe categories), *not* literal body art: Bootstrap Icons carry the slot
  vocabulary and the console greys carry the look. Tapping a filled slot pins
  its server-rendered item card below the grid — cards are plain Django
  markup toggled by class/`hidden` swaps, so no data ever passes through JS.
  The `title` attribute provides desktop hover text as sugar; tap is the
  affordance of record (hover isn't real on phones).
- **Standing** — `.ac-bars` comparing lifetime totals against all living
  mortal characters plus per-day-rate `.ac-tiles`. `player_stats` is snapshot
  totals with no history, so the visuals are comparative by design, never
  time-series; a rank token (`#n`) rides each bar's value.
- **Ledger** — an `.ac-kv` of bank / gold / unspent renown / favors / karma.
  Money is inspect-gated with the rest; it's the most sensitive number here.

**Data.** `player_objects.position_type/position_val` (26 wear slots) joined
to `objects`, `object_flags`, and — via a new `managed = False` `Enchantment`
model, upgrading `PlayerObject.enchant` from a bare int to the FK the DB
already declares — `enchantments`. Object mods come from the
`object_object_mods` through table queried directly (its OneToOne-to-Object
mapping can't represent multiple mod slots). Slot spec + assembly live in
`apps/players/kit.py`; standing math in the view.

**Notes.** Empty slots render dashed/dim so gaps read at a glance; an amber
✦ marks enchanted tiles. Verified: template compile, `manage.py check`,
`node --check`, and Chromium screenshots of a simulated-data preview at
1200px and a true 390px viewport (headless `--window-size` clamps at 500 —
use Playwright device emulation for phone proof).

## 2026-07-27 — Kit goes public; the paperdoll becomes an actual paper doll

**Problem.** The first kit panel (2026-07-26) rendered as a flat auto-fill
grid — organized, but it didn't read as a body — and the whole inspect layer
(kit + standing + ledger) was gated to owner/Eternal while the page already
surfaces remort upgrades publicly. Equipment isn't truly competitive
information for this playerbase.

**Decision.** Two-tier profile, deliberately:

- **Public** (any logged-in viewer of a non-private profile): the prose
  details, remort upgrades, trainable stats, times — and now the **kit**.
  Owner-promoted from the inspect layer per #176.
- **Inspect** (owning account + Eternal+): **standing** and **ledger** — the
  comparative analytics and the money stay the private layer.

The doll itself is now anatomical: two slot columns flank a drawn SVG
silhouette (head/neck/back zone on its left, torso/arms on its right), with
held items and the lower body in a strip beneath a dashed rule. The
silhouette is inline `currentColor` art tinted `--ac-elev` — background, not
foreground; the slots stay the interactive surface. On phones the figure
hides and the columns sit side by side, so the anatomical grouping survives
at 390px without the art. Slot markup consolidated into the `kit_slot.html`
partial; groups defined in `apps/players/kit.py`.

**Also.** A private profile no longer 404s its own account: the owner always
sees their own characters (staff-gating for everyone else unchanged). The
prior behavior meant marking yourself private removed your own profile page —
indefensible once the profile carries a self-view layer.

**Notes.** Verified as before — template compile + render smoke test,
`manage.py check`, Playwright screenshots at 1200px and a true 390px
viewport (scrollWidth 390, no overflow).

## 2026-07-28 — Admin re-tier: a second ambient profile, not an ambient addition

**Problem.** The HUD's ambient tier is built for mortals — attack cluster, XP
strip, hotbar — which is dead weight on an admin character, while the things
staff glance at constantly (the `set o` target, current zone, rank) had no
home. The ambient tier is a closed set (2026-07-17, the HUD extension model),
so admin surfaces couldn't just be piled on.

**Decision.** The ambient tier stays closed *per profile*, and there are now
exactly two profiles:

- **Player** (default): the existing set, unchanged.
- **Admin** (focused session's character is level 21+): the attack cluster
  and XP strip hide, and exactly one element appears — the **admin strip**
  (`#hud-adminstrip`: rank pill · live `set o` target with vnum · current
  zone). Everything else admin lives behind overlay apps, the existing
  extension point.

The trigger is `Admin.Caps.level >= 21` from the focused session's GMCP cache
— a character fact, never an account setting — so multiplay tab-switching
re-tiers automatically via the existing reset+replay path, and a game-side
de-level collapses the HUD back to the player profile. Implementation is one
root class (`hud-admin` on `#connect-app`); adding a third profile or another
ambient element still requires a new ADR.

**Notes.** See the companion entry below for the gating model, and
components.md ("Admin tier") for the widget inventory.

## 2026-07-28 — Admin HUD gating: character level via Admin.Caps, three layers

**Problem.** Staff data (locations, snoop edges, account names) must never
reach a mortal's browser, but the HUD needs to know what the focused
character may do so it can show the right panels and context actions.

**Decision.** Three layers, outermost authoritative (isharmud/ishar-mud#1888):

1. **Game.** Every `Admin.*` GMCP sender re-checks the character's *current*
   level against the feed's floor on every send, and only for connections
   whose `Core.Supports` opted into the Admin package. De-leveling pushes an
   explicit `Admin.Caps {"level":0}` clear; the client wipes all admin state
   on receipt.
2. **Bridge.** The websocket consumer declares `"Admin 1"` only for
   staff-capable accounts (immortal_level > 0 or owns a level-21+ character)
   and drops `Admin.*` frames for everyone else — defense in depth, not the
   boundary.
3. **Client.** `adminCap(name)` (from `Admin.Caps`, floors mirrored from the
   game's command table server-side) gates panels, hotkeys, and context-menu
   rows. Cosmetic only: every action is a plain-text command the game's
   parser re-validates.

Corollaries: destructive staff actions (bolt, trans, snoop, purge, regen,
maintenance) use a **two-tap confirm** in the context menu (`confirm: true`
arms "Confirm: X" on the first tap); `ban` only ever *prefills* the input —
the duration is typed, never defaulted. Account names ride Admin.WhoExtra
only for Eternal+ viewers; host/IP is never sent over GMCP.

## 2026-07-28 — Admin profile v2: the persistent tier is profiled too

**Problem.** The admin re-tier (earlier today) swapped only the ambient
chrome. Living with it immediately showed the persistent panes are just as
mortal-shaped: on an admin character Group and Tracked Spells are dead
weight, the skill hotbar is useless, and the one staff surface an admin
actually monitors — Who with its WhoExtra columns — sat behind Ctrl+F.

**Decision.** The admin profile now covers both tiers:

- **Killed under `hud-admin`:** `#hud-hotbar`, `#panel-group`,
  `#panel-tracked`, their phone dock buttons, the bar/combat hotkeys
  (Alt+digits, Alt+A/O/T, Alt+` — hidden UI must not fire), and the
  "Action bar & combat" group in the keys reference.
- **Promoted:** Who becomes the right column's pinned pane over Chat (the
  slot Tracked vacates, same sizing rules), wearing the standard
  collapsible `panelHeader`. Homing goes through `panelHome(name)` in
  `placePanels` — the single seam for profile-driven placement. On desktop
  the Ctrl+F launcher hides while the pane is persistent; phones keep the
  dock/sheet path (availability is form-factor-aware).

The player profile is untouched — `?demo=1` renders identically — and a
game-side de-level restores it live via the same `Admin.Caps` trigger.

**Notes.** Proofs refreshed in `docs/design/admin-hud/` (desktop re-tier,
player regression eyeballed, 390px dock + who sheet).

## 2026-07-29 — Immortal Trials: application flow, mixed-audience timeline, and the first game-owned column write

**Problem.** The Immortal Trial policy (how mortals join the staff) lived
only in a PDF. There was no way to apply, no review queue, no record of
decisions — and no notification when someone did apply.

**Decision.** A new `apps/trials` app, deliberately assembled from the two
proven halves: the surveys pattern for the player-facing submission (site-
owned `managed = True` tables, Account FK with `db_constraint=False`, fetch +
`JsonResponse` POST with validation in `services.py`) and the feedback
pattern for staff triage (Eternal-gated dashboard/detail, verb services in
`transaction.atomic()` that mutate state + append a system timeline comment +
enqueue a transactional-outbox row). Specific calls:

1. **Five states, no draft.** `submitted ⇄ needs_revision`, terminal
   `accepted / rejected / withdrawn`. "Submitted" *is* under review — the
   7-day clock (`due_at`, stored) starts at submit and restarts on resubmit.
   The clock is **display-only** (countdown/overdue pills, overdue-first
   ordering); no scheduler, no auto-transitions.
2. **One open application per account**, enforced in services with a DB
   backstop: MariaDB has no conditional unique constraints, so a nullable
   `open_slot` column mirrors `account_id` while open (unique; NULLed on
   terminal transitions, and NULLs never collide).
3. **A new site-owned outbox** (`trial_sync_queue`), not rows in
   `feedback_sync_queue` — that table is game/daemon-owned and its action
   enum is a frozen wire contract. Same column shape so the daemon reuses
   its drain loop; the model docstring is the contract's source of truth
   (Discord staff-channel embeds; daemon worker tracked in ishar-mud).
   Notification is Discord-only: the repo has no email infrastructure and
   account emails are unverified login credentials.
4. **Mixed-audience timeline.** One comment model with `kind`
   (staff/applicant/system) + `is_internal`. The applicant view filters
   internal entries; internal comments are **never enqueued** to the outbox
   (the daemon posts where applicants can read). New `.ac-tl--internal`
   timeline variant (warn left edge + warn pill) marks them for staff.
5. **Eligibility is a soft check.** Policy guideline (1 full season, 2
   remorts) computed from `HistoricSeasonStat` + the leaderboard's hardcore
   Coalesce, shown to both sides as "meets the guideline / below the
   guideline" — never a gate.
6. **Acceptance writes `immortal_level`** — the site's first write to a
   game-owned `accounts` column. Invariant: a guarded single-column queryset
   UPDATE (`0/None → IMMORTAL` only, never `account.save()`, never a
   downgrade), atomic with the decision and its outbox row. In-game effect
   depends on the engine's account reload semantics — verify on prod.

**Notes.** `clean_text` (control/bidi stripping) promoted from feedback's
private `_clean` to `apps/core/utils/text.py` for both apps. Public `/trials/`
page carries the policy summary; portal cards + Portal dropdown entries wired
for both surfaces with `TRIALS_PENDING` / `TRIAL_ATTENTION` badges.

## 2026-11-18 — Engagement Track console: an editor for game-owned data, saved through the queue

**Problem.** The season's engagement track was a compiled constant in the
game, so two seasons shipped placeholder rewards. The game now stores tracks
as data with a standard template as the default (ishar-mud#1969); staff need
to see and remix them from a phone (#199).

**Decision.** A God-gated **Engagement Track** page under the Season Console
(`/season/console/track/`), plus a next-season-length control on the Season
Console itself. Specific calls:

1. **The site never writes `engagement_tracks`.** The game holds the live
   track in memory and validates against state the site cannot see atomically
   (claim receipts, loaded titles and objects). A save enqueues
   `engagement_set_track` on `web_admin_queue`, like every other season verb.
   `apps/seasons/tracks.py` mirrors the game's bounds for immediate feedback
   only; the game's result string is the verdict.
2. **Three tabs, one editor.** This season, next season, the standard
   template — same component, one working copy per tab so switching never
   loses edits. A season with no track of its own shows the template's
   milestones and says so; saving gives it its own track.
3. **Live edits are allowed and labelled, not blocked.** The tab that players
   are on carries a warn note, and each milestone shows how many accounts
   have claimed it. Removing a claimed milestone asks first.
4. **Milestone identity is the game's `slot`.** The editor round-trips it and
   omits it on new milestones (pill: "new"); it never invents one.
5. **Game-owned columns the site may be ahead of are read raw and guarded.**
   `seasons.next_duration_months` is not on the `Season` model: a missing
   column there would 500 every season page, where a guarded read just hides
   one control. Same rule for `engagement_tracks` — the page degrades to a
   "deploy the game first" note.
6. **`GOD_COMMANDS`** in `apps/core/models/webadmin.py` replaces the cancel
   endpoint's `startswith("season_")` test, so a new God-floor verb family is
   guarded by adding it to one set.

**Notes.** New component `.ac-track` (catalog updated). Verified against a
local MariaDB with the game schema and the game's real queue drainer: save →
queue row → game applies → page shows the staged track.

## 2026-11-30 — Immortal Trials meet the Aspirant rank: what acceptance means, where rank lives, and how far the site models a trial

**Problem.** The game turned the dead level-21 rank into **Aspirant**, the
trial rank (ishar-mud#2017): 21 Aspirant · 22 Immortal · 23 Artisan ·
24 Eternal · 25 Forger · 26 God. The site still said "Consort", described the
trial as "Immortal (Trial)", and its review flow stopped dead at Accept —
which, since the game opened the `imm` channel at level 21, now also has an
immediate in-game effect nobody was told about (#187).

**Decision.** Three calls, each with more than one reasonable answer.

1. **The account tier keeps its numbers and its names; the site stops
   calling it a rank.** `ImmortalLevel` is five values for the game's six
   staff levels, and the game reads an account as `20 + immortal_level` — so
   the `IMMORTAL = 1` that acceptance writes is level 21, Aspirant, not
   Immortal. The game's enum and its web bridge share the values, so
   renumbering or renaming here would only move the confusion. Instead the
   enum's docstring states the off-by-one, and **a builder's rank is always
   read from the character's `true_level`** (`apps/trials/standing.py`), never
   stored on the application. The Aspirant → Immortal promotion is a `frob`;
   the pages notice it on the next load. *Rejected:* a site-side "promoted"
   flag — a second copy of a fact the game owns, wrong the first time someone
   frobs without visiting the site.
2. **Acceptance still writes the tier, and now says what that does.** The
   confirm dialog, the reviewer note, the timeline entry and the applicant's
   page all state it: from the next login every character on the account,
   mortals included, is on staff chat; no character is raised and no zone is
   granted. *Alternative worth knowing:* defer the write until setup is
   confirmed, so staff chat opens with the rank rather than before it. Not
   taken because the conversation that scopes the project is exactly what the
   channel is for — but it is a one-line move into `start_trial` if staff chat
   before rank proves unwelcome.
3. **The site models the trial only as far as the game cannot.** After Accept
   the review page becomes a checklist of the in-game commands (`frob … 21`,
   `zcreate`, `zperm … grant`, later `frob … 22`), pre-filled and copyable.
   The character step ticks itself from `true_level`; zone grants are
   invisible to the site, so one staff verb — **Setup done** (`start_trial`) —
   records them and starts a display-only four-week project clock
   (`trial_started_at/by`, `project_due_at`), the same shape as the review
   clock. No trial state machine, no "failed" state, no web-triggered frob:
   the game is where a trial happens. Accepted-but-not-set-up applications
   count toward the Portal badge and get a **Needs Setup** queue, so the
   workflow can no longer stall silently.
4. **A command target must be the applicant's own character.**
   `character_name` is free text. The checklist fills it in only when it
   matches a character on the applicant's account; otherwise it shows a
   placeholder, a warning, and the account's real characters — a typo or a
   borrowed name must not have staff frob someone else.
5. **The veil holds on the public site by construction, not by a new rule.**
   Who's Online and player profiles query the `Player` proxy, which excludes
   `true_level >= MIN_IMMORTAL_LEVEL` (21) — every staff character, Aspirant
   included. Nothing to add; the dead immortal branches in `who.html` are
   removed so the template stops implying otherwise. The corollary is the
   rule: **`MIN_IMMORTAL_LEVEL` is the veil's floor**, and a public surface
   that lists characters goes through `Player`, never `PlayerBase`.
   `PlayerBase.is_aspirant()` ("any staff character") replaces `is_consort()`
   and is the predicate for hiding mortal-only detail; `is_immortal()` now
   means proven Immortal or above.
6. **The site does not pretend anyone was notified.** Nothing drains
   `trial_sync_queue` yet (ishar-mud#2018). The dashboard carries a warn note
   saying the queue and its badge are the only announcement, and drops it by
   itself once any outbox row has been marked `done`. `start_trial` enqueues
   nothing, so the outbox contract that worker is being built from is
   unchanged.

**Notes.** No new components — the checklist is `.ac-rows` with
`.ac-row--done` and `.ac-copy`. The rank's rules live in one partial
(`partials/trial_aspirant.html`) shared by the public page and the accepted
applicant's page. Fixed in passing: the review queue's overdue-first ordering
was never applied, because the comment-count annotation groups the query and
Django then drops `Meta.ordering`. Open on the game side: there is no way,
from the site or documented here, to *end* a trial that fails — the account
keeps its tier (and staff chat) until someone lowers it in the game.

## 2026-12-01 — Settings: one screen, a rail of families by scope, the feed as the model

**Problem.** Changing a game preference meant learning the text grammar of
`settings`, `prompt`, `wimpy` and `channels` — the first wall a new player
hits, and one everyone re-climbs each season, because character settings reset
with a new character and only the account's defaults carry over. The game now
publishes `Char.Settings` (ishar-mud#2023): every setting, its value, its
bounds, and the exact command that changes it. Meanwhile the client's own
settings lived in a gear popover and the key reference in a third dialog.

**Decision.**

1. **One Settings screen behind one gear.** A first cut kept the gear popover
   for client settings and gave game settings their own launcher — two icons
   that both meant "settings", split along a line (client vs. game) that is
   about our plumbing, not how a player thinks. Now the gear (and `Ctrl+,`,
   the one non-letter overlay hotkey, because it is the preferences chord
   people already know) opens everything; the popover, the separate launcher
   chip, the dock button and the standalone Keys & commands dialog are gone.
   `F1` and `/keys` open the same screen at the key reference.
2. **A games-style options menu: families on a rail, grouped by scope.**
   Scope — *this character*, *the account*, *this device* — is the thing
   players get wrong, so it is the rail's headings rather than a caption.
   Under each, one family per pane (Gameplay, Autoloot, Verbose messages,
   Prompt, Channels & modes · Terminal, Colors · Input, Notifications, Keys &
   commands). Phones drill down from the list into a family. *Rejected:* one
   long page behind scope tabs (the first cut) — ~45 rows of scrolling with
   nothing to navigate by.
3. **Game families are the feed's own buckets, not a client taxonomy.** A
   family is a `(tier, group)` pair; the client only supplies display names
   for the ones it knows, and an unknown group becomes a family under its own
   name. A setting or submenu the game adds later appears with no web change.
4. **New-character defaults are a view of a family, not a place.** Each
   character family toggles between the live values and the account's
   defaults. Rows where they disagree carry an amber dot (so do their rail
   entries), and the defaults view offers **Use <character>'s** (two-tap) for
   that family — the end-of-season move. It sends each differing row's own
   `set_default`; there is no bulk command in the contract.
5. **The feed is the whole model.** Labels are the feed's `desc`; commands
   are the feed's `set` / `set_default` / `toggle` plus a value the row
   allows. The client knows no setting names except the two cross-row rules
   the contract states (colors need `ansi`; foreground ≠ background) and which
   prompt row the top-level `prompt` marks as in use.
6. **Game controls are never optimistic.** A control sends its command, dims
   as pending, and moves only when the next feed arrives. A refused or no-op
   command sends no feed, so after 4s the row says "No change — the game's
   reply is in the terminal." Device settings are local and apply at once.
7. **Settings is the one overlay that outlives the HUD.** It opens with the
   interface hidden and before login (device families only, with a line
   saying the rest arrives in game) — `always` in `OVERLAYS`. Its controls
   also don't close the phone sheet: every other HUD button is
   fire-and-dismiss, a settings screen is worked through row by row.

**Convention.** Any future feed that carries its own commands gets the same
treatment: render from the feed, send only what the feed spells, show pending
rather than guess. Any future *setting*, client or game, goes in this screen —
a second settings surface is a bug.

Supersedes the surfaces in "Keys & commands: one registry, two surfaces"
(2026-07-28): the registry and `/help` stand; the panel now lives in Settings.

## 2026-12-11 — The phone client has two postures

**Context.** Desktop `/connect` landed; the phone version did not. Players'
words: hard to read, hard to type, clunky controls, doesn't flip sideways.
Measured, the causes were structural rather than cosmetic. With the keyboard
down the terminal got about a third of the page (~12 lines) under a site
navbar, a wrapping topbar, a scrolling nine-tab dock and a micro-menu; with
it up, almost nothing. A phone on its side is wider than 768px, so it fell
into the *desktop* layout. And the only one-thumb movement was a rose
overlaid on the text it was meant to keep readable.

**Decision.**

1. **The session is the whole screen.** On a phone `#connect-app` is fixed
   and tracks the visual viewport; the site navbar is gone, its one useful
   link folded into the topbar's `⋯` menu with sessions, date, search, text
   size and settings. The strip itself is vitals only.
2. **Two postures, switched by the keyboard — never both at once.** A phone
   player is either reading and acting, or typing. **Play**: terminal, input,
   a thumb deck (d-pad left, attack row and all ten bar slots right) and five
   dock tabs. **Type** (`.kb`): the deck and dock leave, the terminal takes
   everything above the keyboard, and Tab-completion becomes a row of chips
   over the keys (recent commands when the line is empty). `.kb` is set by
   the visual viewport shrinking or, sooner, by a touch focusing a text
   field; script-only focus doesn't count, and HUD taps never focus the input.
3. **The dock is five fixed tabs** — Here, Group, Chat, Bag, More. Fixed
   positions build thumb memory; a scrolling tab bar can't. More is a tile
   grid of everything else (Tracked Spells and the overlay apps) and carries
   their unread/alarm dots. A panel opens in flow in the deck's place, so it
   never covers the terminal or the input.
4. **Hold a slot for its targets.** A tap fires at the current target; a
   hold opens the slot's ordinary menu with the room's attackables (or, for
   a defensive ability, the group by lowest health) — slide and release, or
   lift and tap. One component (`openMenu`), not a new radial.
5. **Sideways is a layout, not an accident.** "Phone" is now
   `(max-width: 767.98px), (pointer: coarse) and (max-height: 540px)`.
   `.land` puts the deck on two rails, fits the font to 80 columns (until
   the player sizes it there; landscape keeps its own size), turns the dock
   into topbar icons and opens panels as a side sheet.
6. **Legibility.** Phones use the platform monospace instead of Courier New,
   whose hairlines wash out at 13px; pinch resizes the terminal text.

**Rejected.** A free-form button editor in the Blowtorch manner — the bar's
existing assign/lock model already covers it, and a second layout system is
entropy. A d-pad "hold for doors" menu — the room feed carries no door state.
An installable-app shell (manifest, wake lock) — worth doing, separately.

**Convention.** Anything new on the phone goes in one of four places: the
vitals strip (ambient, earns its pixels), the deck (acts with one tap), a
dock tab (read every few seconds), or More. A fifth surface is a bug.

Supersedes, on phones only: the scrolling dock and the tap-to-move rose
overlay of "The connect session is a first-class surface" (2026-07-12), and
"the dock is the phone's micro-menu" in the HUD extension model (2026-07-17)
— More is. Desktop is unchanged.

**Verified** in headless Chromium with touch emulation against the real
client in demo mode (`docs/design/phone-shell/`). Not verified: a real
device, iOS Safari's keyboard and viewport behaviour, the live game.

## 2026-12-12 — First phone feedback: a bar that holds still, a view that follows

**Context.** First real-device report on the phone shell (Android Chrome, a
Fated): the bar "loses its icons randomly", no visible way to choose what
goes on it, the target chip skips mobs, and the terminal won't stay on the
newest line — worst at login and rent, where the y/n prompt sits off screen.

**Decision.**

1. **The auto bar's membership is fixed.** It was "usable damage/heal, then
   anything cooling", so a slot left the bar whenever its ability was
   blocked — resting, out of mana, on cooldown. It is now damage and heal
   first in feed order; blocked slots dim in place like pinned ones.
   Amends the auto-mode rule in the action-bar entry.
2. **Auto mode carries one tool: `+`,** which opens Abilities (star to pin).
   The lock replaces it once anything is pinned.
3. **A pinned ability the feed no longer lists keeps its name,** struck
   through, instead of rendering as a blank cell. A Fated's set changes with
   each life; a blank read as a lost icon.
4. **Target cycling walks feed order.** Only the first pick prefers a
   hostile. Re-ranking hostiles to the front on every press skipped mobs
   whenever a fight changed the ranking, and a shared handle could trap the
   walk between two candidates.
5. **Only the player's scroll unpins the terminal.** A refit or a burst of
   output that leaves the viewport short of the bottom snaps back down;
   scrollback still holds once the player has scrolled by touch, wheel or key.
6. **No deck before a character is in play** (`.pregame`, phones): the login
   menus get the whole screen.

**Verified** in headless Chromium only. Item 1 is the likeliest cause of the
reported loss, not a confirmed one: an empty bar on a rested, full-mana
character would also follow from an empty or all-unusable `Char.Skills`,
which needs a look at what the game sends a Fated.

## 2026-12-12 — Target cycling reaches vendors and friendly NPCs, last

**Context.** The cycle never landed on shopkeepers or friendly-hinted NPCs
(the misclick-safety rule). A player read that twice as a broken button —
"unable to target the merchant" — and the only route, the occupant row's
menu, is not where anyone looks.

**Decision.** They join the walk, after every ordinary candidate, in feed
order. Selecting a target attacks nothing and the chip names it, so the
hazard left is a cast at a vendor the player had to cycle past everything
else to reach. Players and the player's own followers stay excluded. Bar
slot menus still offer ordinary targets only. In a room holding nothing
else, the first press does land on the vendor.

Amends the cycle rule in the attack/assist entry and item 4 above.

## 2026-12-12 — The ✚ target gets a control of its own

**Context.** Beneficial abilities have always followed a second target (✚),
but it could only be set from an occupant's menu and, on a phone, could not
be seen at all. A healer had no one-thumb equivalent of the ⚔ chip.

**Decision.**

1. **A ✚ control beside the ⚔ chip** (`Alt+G`, Shift reverses). It walks the
   group members in the room, tank first, and ends each lap on "self" — no ✚
   target, so a defensive ability goes out bare. It exists only when there
   is someone to aim at.
2. **On the phone deck it is a slot-sized cell** (glyph over the name), not a
   second pill, so the ⚔ chip keeps the row's spare width. On the landscape
   rail it is a glyph on the bar tools' line; the name is the ✚-marked row of
   the group list.
3. **Paying for the space.** The bar's lock and pager stack in one cell on
   the portrait deck, and the ⚔ chip's ✕ is dropped on phones: the ⚔ cycle
   now ends each lap on "no target" everywhere, so it clears itself.

**Known limit.** Grouped *and* a loyal follower present puts five controls
on the row and the ⚔ chip shrinks to a glyph. The target's name is still on
its row in Here; a real fix means moving the order-followers control.

## 2026-12-12 — Live level and remorts are the standing; records are context

**Context.** Since ishar-web#50 the leaderboard, profile and portal showed a
hardcore character's `player_stats.hardcore_level` / `hardcore_remorts`, and
Who's Online showed `players.true_level`. The game only ever raises all
three, so a remorted character read "level 20" and a dead-and-restarted one
read its old best. Players use Who's Online to find a group in their level
range; a column of 20s defeats it (isharmud/ishar-web#210).

**Decision.**

1. **Every surface shows and ranks by the live values**:
   `player_common.level` (`Player.level`) and `players.remorts`.
   `true_level` is used only for the immortal gate.
2. **A hardcore record above the live value is shown as secondary context**
   (`best_level` / `best_remorts`): a dim `best N` line in the leaderboard
   cell, and a "best run" line on the profile. It never ranks. Trial
   eligibility still counts the record, since it asks what a player has
   achieved, not where they stand.
3. **The season Tension board lists climbs in progress** in a panel below
   the banked ranking: living Fated characters with knots tied, ordered by
   locked Tension, then remorts, with no `#` column: the banked table keeps
   its rule that only a completed climb ranks.
4. **Remort upgrades show both price tracks**, Classic and Hardcore/Fated,
   on each row. The game prices hardcore characters from the `survival_*`
   columns, so the site labels them as hardcore.

**Notes.** Numeric `.ac-table` headers now right-align over their values
(`thead th.ac-table__num`); the generic `thead th` rule had been
out-ranking `.ac-table__num` on every table.

## 2026-12-17 — Feedback triage gets bulk actions, and lists get a selection pattern

**Context.** Triage was one report at a time. Two jobs make that slow: after a
release, closing the batch of reports it fixed; and handing a run of fresh
bugs to Claude. Both were a click into each report's detail page.

**Decision.**

1. **Three bulk verbs: Ack, Assign Claude (Gods), Resolve.** Each report runs
   through the same service call as its own button, one transaction per
   report, so one bad row can't roll back the rest. Assign Claude also
   acknowledges, so the claim and its Discord echo happen as they would by
   hand. One optional note goes along as the resolution note or as Claude's
   instructions.
2. **A verb that doesn't fit a report skips it rather than forcing it.**
   Resolve never turns a won't-fix or duplicate into "fixed"; Assign Claude
   skips closed reports and any report Claude already has, so a re-run never
   posts a second `@claude` comment. The response lists every skip with its
   reason. Skipped and failed rows stay picked; done rows are unpicked and
   repainted in place.
3. **"Assigned to Claude" is read from the outbox.** A queued or delivered
   `assign_claude` task in `feedback_sync_queue` is the only record the site
   has; a parked (`error`) task doesn't count. It drives a robot mark on the
   row and a **Claude** flag filter. With the filter on, select the page and
   resolve: that is the after-release sweep.
4. **Selection is a console pattern, not a feedback one** (`.ac-row__pick`,
   `.ac-rows__head`, `.ac-bulk`; see components.md). Any future list that
   needs bulk verbs uses it.
5. **Bulk verbs confirm first.** A native `confirm()` names the count and the
   outward effect (Discord echoes, one `@claude` run per report), because a
   mis-tapped bulk button on a phone is costly.


## 2026-12-17 — Triage shows when a report's fix has merged; Fix Merged replaces the Bountied tile

**Context.** After a release, the reports it fixed still read as open until
someone checked each promoted report's issue on GitHub. The site holds no
GitHub token, so the game's worker now records each promoted, still-active
report's issue state and the merged PR that fixed it on the `feedback` row
(isharmud/ishar-mud#2155, `docs/feedback_sync_contract.md`).

**Decision.**

1. **A green "merged" pill on the row links the fix PR**, and the detail page
   shows the GitHub state, the time of the last check, and the PR. The pill
   appears only when a fix has merged; an open issue with no fix gets no mark.
2. **A Merged filter, and a Fix Merged tile in place of Bountied.** The tile
   counts active reports whose fix has merged: the one number that says there
   is work to close after a release. Its flow is to tap the tile, select the
   page, and bulk Resolve. Bountied counted bounties ever awarded, closed
   reports included, which isn't a triage signal. It stays as a filter chip.
3. **Linked pills are a component concern.** An `<a class="ac-pill">` keeps
   its variant color and drops the underline in `admin-console.css`, so
   templates no longer patch links with `text-decoration-none`. That fixed a
   green pill rendering blue link text.

## 2026-12-21 — Numbers render raw; display grouping is opt-in with `|intcomma`

**Context.** `USE_THOUSAND_SEPARATOR = True` made Django group every integer a
template printed, so a value of 1000 or more rendered as `1,000` in places a
machine reads back. The log viewer's line-count `<option value>`s posted
`1,000`, which `int()` rejected, so every choice over 500 fell back to 500.
The leaderboard's sort keys (`data-key`) became `NaN` under `Number()`, so
renown stopped sorting once any player passed 1,000. Primary keys and task ids
in `value=`, `data-id=` and `data-cancel-task=` attributes (feedback triage
and bulk actions, the patch-note console, survey options, the season, track
and events queues), `?page=` links, and the inline
`const REPORT_ID = {{ report.pk }}` on the feedback detail page were each one
id away from breaking. That last one becomes a JavaScript syntax error that
kills every button on the page.

**Decision.**

1. **`USE_THOUSAND_SEPARATOR = False`** in `settings.py` and
   `settings.example.py`. A bare `{{ n }}` renders as `1000`.
2. **Display grouping is explicit**: `{% load humanize %}` and `|intcomma`,
   which groups whatever the setting says. Use it on any displayed quantity
   with no game-imposed cap: money, renown, essence, experience, achievement
   points, deaths, play time, lifetime quest and challenge totals, account
   counts, sums across a season. Leave capped domains plain: level, remorts,
   Tension, stats, pages, short staff-queue counts. Leave identifiers plain
   too, even when they are displayed: a vnum or a report number is a name,
   not a quantity, and reads wrong as `1,204`.
3. **No `|unlocalize`.** It is redundant now, and the existing uses in
   `trial_apply.html` were removed with the `l10n` load.
4. **Numbers formatted in Python stay formatted in Python.** The profile's
   standing bars already build their display strings with `f"{n:,}"`; that
   is fine for strings that are only displayed.

**Why.** The failure modes are lopsided. With grouping on by default, a missed
spot is a broken action or a dead script, and it appears only once data
crosses 999, long after the template shipped. With grouping opt-in, a missed
spot is a number without commas. Keeping the setting and adding `|unlocalize`
to every machine attribute would leave the trap armed for every future
template, and nothing would catch the next omission.

**Notes.** Django admin (Jazzmin) list and read-only displays follow the
setting, so admin numbers no longer group. That is acceptable for a staff
surface, and it removes the commas admin had been putting in ids.

## 2026-12-23 — The public profile shows standing, not holdings

**Problem.** A player reported that profiles share too much. Any logged-in
viewer could read an account's bound threads, woven and loose essence, exact
play time and exact logon/logout times. The Remort Upgrades panel also listed
Vitality (an essence upgrade) as if it were bought with renown.

**Decision.** A public profile carries what a character has *achieved*; what
it *holds* belongs to the owner. Amends 2026-10-15 (Tension) and 2026-07-27
(the two-tier profile).

- **The Loom leaves the profile** and stays on the owner's portal. The Tension
  panel shows this life's Tension, remorts, season best and lifetime best with
  their board ranks, and the tied knots. "Banks on ascension" and the loom
  burden are gone with it.
- **Achievement points** join the public details.
- **Time played** moves to the ledger. Logon and logout collapse into a
  day-level "last seen": the autosave rewrites `logout` mid-session, so the
  pair was unreliable as well as intrusive.
- **Ledger and standing** stay gated to the owner and Eternal+, and now say
  so. An owner could not tell the panels were private.
- **Remort Upgrades** follows the game's own rule (`can_buy` and not an
  essence perk).
- **The Tension boards drop loose essence**, which never affected rank. Woven
  stays, because it breaks ties.

**Notes.** The account name stays public: it is already visible in game.
Profile ranks and the boards share one queryset (`tension_board`), so they
cannot disagree.

## 2026-12-23 — Fated pay is ranked, by the season's own terms

**Problem.** The Loom showed woven and loose essence as if a season paid their
sum. The game pays an account's three best runs, or its season remorts where
those come to more (ishar-mud#1990, #2129). The portal's "Earned this season"
tile was a third figure, from the pre-Fated formula.

**Decision.** Amends 2026-10-15 (Tension).

- **Climb pay leads the Loom.** Once there is more than one run, each is listed
  with its share, as `season` lists them. A line says whether the runs or the
  remorts are paid.
- **The terms come from the `seasons` row** (`PayTerms`): the slope's knee, the
  rate past it, and the run divisors. The guide's wording reads them too, so
  it changes with the season. Terms the game would refuse fall back to the
  standard ones, as they do there.
- **`apps/fated/essence.py` holds the pay arithmetic,** free of Django, with
  the game's own unit-test tables pinned in `apps/fated/tests.py`.
- **The HUD shows the feed's `climb_pay`** and computes nothing.
- **"Earned this season" is hidden in a Fated season.** The exact total needs
  the engagement milestone count, which the game does not store yet
  (ishar-mud#2005), so the site shows climb pay and points to `season`.
- **`.ac-tiles` go two abreast on phones,** site-wide.

**Notes.** `Account` and `Season` now name columns from the game's
`fated_ranked_runs` migration, and both load on nearly every request. Deploy
the game first: without those columns the whole site fails, not one panel.

## 2026-12-24 — Trial applications get a review step

**Problem.** An applicant's typos went straight to staff. The form submitted
in one tap, and an application under review can't be edited.

**Decision.** Amends 2026-07-29 (Immortal Trials).

- **Review, then submit.** The form's button opens a read-only view of what
  staff will read, in the same `.ac-kv` / `.ac-quote` markup as the
  application page. Submitting happens only from there. Revisions use it too.
- **It is a client-side step on the same page,** so there is still no draft
  state. A history entry makes the browser's Back button return to editing
  rather than leave and lose the text.
- **Required fields use native constraint validation,** so gaps are flagged
  before the review. The service layer remains the authority.

## 2026-12-24 — Trial applications stay editable, and edits leave a diff

**Problem.** Review-before-submit doesn't help someone who spots the mistake
afterwards. The lock protected staff from text changing under them.

**Decision.** Amends 2026-07-29 (Immortal Trials) and the entry above.

- **An applicant can edit until staff decide.** A visible record replaces the
  lock: each edit adds a timeline event with a word-level diff of every changed
  field. Resubmissions carry the same diff.
- **The diff is stored on the comment** (`trial_comments.changes`), unfolded,
  so both versions can be recovered. Folding long unchanged runs is display.
- **An edit doesn't restart the review clock** or count as a revision, and it
  isn't sent to the outbox, whose verbs are a contract with ishar-mud#2018.
- **The form posts the status it was opened under.** If staff act meanwhile the
  save is refused. Otherwise an edit finished after a decision would have
  opened a new application.

## 2026-12-24 — Immortal Trial activity reaches the staff Discord channel

**Problem.** The trial outbox had no reader, so a new application or reply was
visible only to staff who opened the review queue (ishar-mud#2018).

**Decision.** Amends 2026-11-30 (call 6).

- **The game posts, not the site.** The site still holds no webhook. The game
  drains `trial_sync_queue` once a minute into the channel behind its
  `STAFF_DISCORD_WEBHOOK`, one embed per event, linked to the review page.
- **Setting up a trial is now enqueued** (`started`). It was held back only
  while the worker was being built.
- **Internal notes still never leave the site.** Discord channel permissions
  are outside its control.
- **The review queue's "nothing announces a new application" note is removed,**
  with the query behind it.
- **Applicant edits are announced too,** naming the changed fields; the diff
  stays on the review page. Amends "Trial applications stay editable" above.
- **Applicants are limited to ten submissions, edits and replies an hour.** All
  applications share one queue, so a flood would delay everyone else's events.
  Withdrawing is never limited.
- **Old events are not replayed.** A row over a day old is posted only if it is
  the latest on an application waiting on staff.

**Notes.** Deploy the game before the site: a worker that does not know
`started` or `edited` would mark it `error`.
