/*
 * Ishar browser-client HUD.
 *
 * A small vanilla state store fed by GMCP messages (forwarded by the telnet
 * bridge on the "\x00GMCP <Package.Message> {json}" channel) that renders a
 * heads-up display around the xterm terminal. It consumes the same GMCP feeds
 * the Mudlet package does, but leans on the browser to go past what Lua/Geyser
 * can offer: touch-first context menus, a scroll-bounded Abilities browser (so
 * an immortal's 400-skill list can't bury the screen), a room-Occupants panel
 * with click-to-attack and default hostile/beneficial targets that make the
 * hotbar target-aware, collapsible panels, and a translucent tap-to-move
 * compass rose on phones.
 *
 * All player actions remain plain-text commands sent over the existing
 * WebSocket — the game server ignores inbound GMCP — so widgets only ever call
 * api.send()/api.prefill(). The terminal stream is never touched here.
 *
 * XSS discipline: every data-derived node is built with createElement +
 * textContent (the el() helper). No innerHTML anywhere in this file.
 *
 * Public surface (window.IsharHUD):
 *   init({ send, prefill, onLayoutChange, onComm })  wire to the connect page
 *   onGmcp(name, jsonBody)                            feed a GMCP message
 *   reset()                                           clear state on (re)connect
 *   keyHelp()                                         the HUD's hotkey registry
 *   setConnected(bool) / completions() / demo()
 */
(function () {
    "use strict";

    var CHAT_MAX = 200;
    var QUICKBAR_MAX = 12;   // suggestions shown in "auto" mode (nothing pinned yet)
    // WoW-style action bar: fixed, numbered, hotkey-addressable slots. Two pages
    // of ten (Alt/Ctrl+1..0 fire the visible page); slot 10 is keyed "0".
    var SLOTS_PER_PAGE = 10;
    var SLOT_PAGES = 2;
    var SLOT_MAX = SLOTS_PER_PAGE * SLOT_PAGES;   // 20 assignable slots
    var SVGNS = "http://www.w3.org/2000/svg";
    var XLINKNS = "http://www.w3.org/1999/xlink";

    // ------------------------------------------------------------------
    // State
    // ------------------------------------------------------------------
    var S = {
        vitals: null, status: null, time: null, room: null,
        equipment: [], inventory: null, train: null,
        affects: null, group: null, groupRaw: null, who: null, occupants: [],
        // Room.Contents — ground objects (corpses, drops, containers) and
        // active harvest nodes; rendered under the occupants in the Room panel.
        roomItems: [], roomNodes: [],
        skills: [], cooldownExpiry: {}, cooldownTotal: {}, usable: {},
        professions: [], recipes: [], craft: null,
        chat: [], connected: false,
        // Default targets (from Room.Occupants) that make the hotbar
        // target-aware: offensive abilities → hostile, defensive → beneficial.
        tgtHostile: null, tgtFriendly: null,
        // Admin.* staff feeds (level-gated game-side; adminCaps is the client
        // gate for every admin surface — null means mortal, full stop).
        adminCaps: null, builder: null, whoExtra: null,
        zones: null, adminPanel: null, adminStat: null
    };

    // Persisted client prefs (localStorage): the action-bar slot assignments,
    // per-skill icon overrides, collapsed panels, and Abilities-browser filters.
    var slots = loadSlots();                  // sparse array, index 0..SLOT_MAX-1 -> skill key
    var iconOverrides = loadMap("ishar.icons"); // per-player pick: skill key -> game-icons name
    var curatedIcons = {};                     // site-shipped standardized map: skill id -> icon (set in init)
    var hotbarPage = 0;                        // which page of ten is visible
    // Action-bar lock (WoW-style): locked (default) fires on tap/hotkey and can't
    // be dragged; unlocked is edit mode — taps rearrange instead of firing.
    var barLocked = localStorage.getItem("ishar.barUnlocked") !== "1";
    var pickedSlot = null;                     // tap-to-swap source (edit mode)
    // Per-character bar sync (isharmud/ishar-web#167). Signed in, the action
    // bar lives server-side keyed on the connected character; localStorage is
    // a write-through cache and the guest fallback. barChar is the character
    // whose bar is currently live (set from Char.Status).
    var barCfg = { url: "", csrf: "", authed: false };
    var barChar = null;
    var barSeq = 0;            // fetch generation, guards a stale async load
    var barSaveTimer = null;   // debounce handle for the save POST
    var barPending = null;     // {name, slots} snapshot awaiting the debounce
    var spriteUrl = "";                        // game-icons sprite URL (set in init)
    var biUrl = "";                            // Bootstrap Icons sprite URL (set in init)
    var collapsed = loadSet("ishar.collapsed");
    // Which containers the player has expanded to view. Packs start COLLAPSED
    // (default absent = closed): a carried bag shouldn't spill its whole
    // contents into the inventory view unasked.
    var expanded = loadSet("ishar.itemsExpanded");
    // Chat: a single-select category filter over the log, and the channel the
    // targeted input routes to. Categories fold the game's real channel labels
    // (Comm.Channel: World, Bazaar, Recruit, Say, Shout, Yell, Tell,
    // Whisper, Group, System, …) into Public / Tells / Group. The send list is
    // [display, verb] — "Group" routes via `gtell`. Both prefs persisted.
    var CHAT_CATS = ["all", "public", "tells", "group"];
    var CHAT_SEND = [["World", "world"], ["Bazaar", "bazaar"], ["Recruit", "recruit"],
                     ["Say", "say"], ["Shout", "shout"], ["Yell", "yell"], ["Group", "gtell"]];
    var chatFilter = loadChoice("ishar.chatFilter", CHAT_CATS, "all");
    var chatChannel = loadChoice("ishar.chatChannel", CHAT_SEND.map(function (o) { return o[1]; }), "world");

    // Group panel density: "full" (HP/MP/MV triple + chips, small groups) or
    // "compact" (one scannable line per member — HP bar · % · status · range —
    // sorted low-HP/tank first, panel scrolls, for a raid). Two opinionated
    // presets, not a field-picker. Persisted.
    var GROUP_DENSITIES = ["full", "compact"];
    var groupDensity = loadChoice("ishar.groupDensity", GROUP_DENSITIES, "full");

    var QUEST_TABS = ["active", "done", "all"];
    var questFilter = { q: "", tab: loadChoice("ishar.questFilter", QUEST_TABS, "active") };

    var abilityFilter = { q: "", type: "all", usableOnly: false };
    try {
        var af = JSON.parse(localStorage.getItem("ishar.abilityFilter"));
        if (af && typeof af === "object") {
            // Legacy "fav" filter is now "bar" (on the action bar).
            if (typeof af.type === "string") abilityFilter.type = (af.type === "fav" ? "bar" : af.type);
            if (typeof af.usableOnly === "boolean") abilityFilter.usableOnly = af.usableOnly;
        }
    } catch (e) {}

    var api = { send: function () {}, prefill: function () {}, onLayoutChange: function () {}, onComm: function () {}, onVitals: function () {} };
    // True while connect.html replays a session's cached GMCP (tab switch):
    // event-ish reactions (the Inspector auto-open) stay quiet during replay.
    var replayingNow = false;
    function setReplaying(on) { replayingNow = !!on; }
    var dom = {};
    // The map subsystem (hud-map.js) plugs in through registerMap() — the
    // whole mapper stays behind this one seam so a missing/stale-cached
    // hud-map.js degrades to the rose-only HUD.
    var mapMod = null;
    var roseTab = "rose";   // "rose" | "map" — pinned Room-panel tab
    try { if (localStorage.getItem("ishar.roseTab") === "map") roseTab = "map"; } catch (e) {}
    var hudOn = false;
    var sheetName = null;

    // Phone layout = deck + dock + sheet; desktop = columns + overlay windows.
    // The second clause is a phone held sideways: wider than the 768px
    // breakpoint, but short and touch-first. hud.css carries the same query.
    var mqMobile = window.matchMedia("(max-width: 767.98px), (pointer: coarse) and (max-height: 540px)");
    var mqWide = window.matchMedia("(min-width: 1200px)");

    // Panel homes for desktop; sheet order for phones (matches the dock).
    // The compass rose (room) is pinned to the bottom of the left column, so
    // its desktop home is #hud-left itself (a flex footer) while the scrolling
    // panels live in #hud-left-scroll (placePanels re-homes them in THIS order).
    // Occupants sits last in the scroll — directly above the pinned rose — so
    // the movement (rose) and interaction (occupants) surfaces are together at
    // the bottom, nearest the input.
    var PANELS = ["more", "inventory", "group", "occupants", "room",
                  "tracked", "chat", "train", "abilities", "who",
                  "professions", "map", "quests", "season", "achievements",
                  "settings", "zones", "admin", "inspect"];
    var PANEL_HOME = {
        occupants: "hud-left-scroll",
        group: "hud-left-scroll",
        room: "hud-left",
        // The two persistent right-column panes. Tracked Spells is pinned above
        // Chat by CSS order (placePanels re-appends after a phone→desktop swap,
        // so DOM order can't be relied on).
        tracked: "hud-right", chat: "hud-right",
        // Reference surfaces are micro-menu overlays (the bottom sheet on phones).
        // "more" is the phone launcher grid; on desktop it just parks here.
        more: "hud-overlay-body", inventory: "hud-overlay-body", train: "hud-overlay-body",
        abilities: "hud-overlay-body", who: "hud-overlay-body",
        professions: "hud-overlay-body", map: "hud-overlay-body",
        quests: "hud-overlay-body", season: "hud-overlay-body",
        achievements: "hud-overlay-body", settings: "hud-overlay-body",
        zones: "hud-overlay-body",
        admin: "hud-overlay-body", inspect: "hud-overlay-body"
    };

    // ------------------------------------------------------------------
    // Overlay apps — the micro-menu registry, THE single point of extension
    // for transient HUD surfaces (docs/design/decisions.md 2026-07-17: the
    // HUD extension model). Each entry needs: a [data-overlay=key] button in
    // #hud-micro, an OVERLAY_ICONS glyph (its tile in the phone's More grid),
    // a #panel-<key> node inside #hud-overlay-body, and PANELS/PANEL_HOME
    // entries (Settings has no micro button — the topbar gear opens it). Desktop opens the
    // #hud-overlay window; phones open the same panel in the bottom sheet.
    // Hotkeys are Ctrl+<key>, strict single-modifier — a letter, except
    // Settings, which takes the conventional preferences chord (Ctrl+,).
    // ------------------------------------------------------------------
    // Reserved hotkey letters (never register these): "l" (Ctrl+L clears the
    // terminal — bound in connect.html and would be silently shadowed since
    // this handler runs first). Ctrl+<letter> may shadow a browser default
    // (Ctrl+P = print, Ctrl+F = find, Ctrl+S = save) — deliberate, and only
    // while the app is available. Ctrl+F for Who is the old `finger` alias; it
    // costs little here since the scrollback search is Ctrl+Shift+F (a distinct
    // chord, unaffected) and browser find can't read the canvas terminal anyway.
    var OVERLAYS = [
        // Character-reference surfaces (migrated out of the columns/tab bar,
        // 2026-07-19). Each is available once its feed has data, so a launcher
        // never opens an empty window and its hotkey only shadows the browser
        // default while there's something to show.
        // Bags: all storage in one place (worn packs + carried). Migrated out of
        // the left column with item pinning, 2026-07-19.
        { key: "inventory", title: "Bags", hotkey: "i",
          render: function () { renderInventory(); },
          available: function () { return bagsHaveContent(); } },
        // Character: worn gear beside the stat sheet in one overlay (2026-07-19,
        // merged from the split Gear/Character apps — gear drives the stats it
        // sits next to, and one "character screen" beats two hotkey trips).
        { key: "train", title: "Character", hotkey: "k",
          render: function () { renderEquipment(); renderTrain(); },
          available: function () { return (S.equipment || []).length > 0 || !!(S.train || S.status); } },
        // Skills → Ctrl+S (matches the dock's "Skills" label); Who → Ctrl+F for
        // the old `finger` alias (W is un-interceptable — Ctrl+W closes the tab).
        { key: "abilities", title: "Abilities", hotkey: "s",
          render: function () { renderAbilities(); },
          available: function () { return (S.skills || []).length > 0; } },
        { key: "who", title: "Who", hotkey: "f",
          render: function () { renderWho(); },
          // Under the admin profile Who is a persistent right-column pane on
          // desktop — the launcher would open an empty window (the panel
          // node lives in the column). Phones keep the dock/sheet path.
          available: function () {
              return !!(S.who && S.who.players && S.who.players.length) &&
                  (mqMobile.matches || adminLevel() < 21);
          } },
        { key: "professions", title: "Professions", hotkey: "p",
          render: function () { renderProfessions(); },
          // The activity bar must stay reachable even in the (theoretical)
          // no-professions-but-harvesting state.
          available: function () { return (S.professions || []).length > 0 || !!S.craft; } },
        { key: "map", title: "Map", hotkey: "m",
          render: function () { if (mapMod) mapMod.renderOverlay(); },
          // Account-gated: guests map nothing, so they get no launcher.
          available: function () { return !!(mapMod && mapMod.enabled()); } },
        // Quest Log: Char.Quests dynamic state joined to the web-served
        // static catalog; tracked quests pin to the top and feed the
        // objectives tracker over the terminal (isharmud/ishar-web#150).
        { key: "quests", title: "Quest Log", hotkey: "q",
          render: function () { renderQuests(); },
          available: function () { return (S.quests || []).length > 0; } },
        // Season: identity + countdown, the engagement track (progress,
        // milestones, per-activity breakdown), essence, and active events.
        // Char.Season feed (isharmud/ishar-mud#1845); also opened by the
        // clickable season pill in the topbar clock strip.
        { key: "season", title: "Season", hotkey: "e",
          render: function () { renderSeason(); },
          available: function () { return !!S.season; } },
        // Achievements: account standing (points, completion, live criteria)
        // from Char.Achievements (isharmud/ishar-mud#1847). Deliberately
        // second-tier — no topbar presence; the launcher chip, Ctrl+H, and a
        // Character-overlay row are the only doors (isharmud/ishar-web#157).
        { key: "achievements", title: "Achievements", hotkey: "h",
          render: function () { renderAchievements(); },
          available: function () {
              return !!(S.achievements &&
                        (S.achievements.rows.length || S.achievements.points));
          } },
        // Settings: the one settings screen — game settings from Char.Settings
        // (isharmud/ishar-mud#2023), the client's per-device settings, and the
        // key reference. Opened by the topbar gear; `always` keeps it usable
        // with the interface hidden and before login.
        { key: "settings", title: "Settings", hotkey: ",", always: true,
          render: function () { renderSettings(); },
          reset: function () { settingsNav = true; settingsCopyArmed = false; } },
        // Zones (staff): the zones table with live regen state and row
        // actions (regen/purge/goto). `admin: true` keeps it out of the key
        // reference for mortals; available() hides launcher + hotkey unless
        // Admin.Caps grants it (isharmud/ishar-mud#1888).
        { key: "zones", title: "Zones", hotkey: "z", admin: true,
          render: function () { renderZones(); },
          available: function () { return adminCap("zones") && !!S.zones; } },
        // Admin (staff, Eternal+): the `admin` menu as a control panel —
        // game state toggles, season block (Forger), world clock/moons,
        // lookups. Buttons send the matching `admin …` subcommands.
        { key: "admin", title: "Admin", hotkey: "a", admin: true,
          render: function () { renderAdminPanel(); },
          available: function () { return adminCap("admin") && !!S.adminPanel; } },
        // Inspector (staff): the last Admin.Stat payload, organized. Auto-
        // opens on a live frame (you just ran `stat` or tapped Inspect),
        // never on a tab-switch replay.
        { key: "inspect", title: "Inspector", hotkey: "x", admin: true,
          render: function () { renderInspector(); },
          available: function () { return adminLevel() >= 21 && !!S.adminStat; } }
    ];
    var overlayName = null;   // open overlay app key (desktop), or null

    // Position capability ranking (index = capability), from the game's
    // posn_names[] (constants.c). Higher rank = more capable; a skill whose
    // min_position outranks the player's current position is greyed.
    var POS_RANK = {
        dead: 0, mortal: 1, stunned: 2, paralyzed: 3, sleeping: 4,
        grappled: 5, resting: 6, sitting: 7, riding: 8, standing: 10,
        fighting: 10   // upright in combat: treat as Standing
    };
    function posRank(name) {
        var r = POS_RANK[String(name || "").toLowerCase()];
        return r == null ? 10 : r;   // unknown → lenient (server re-validates)
    }

    // Item type → "use" verb (mirrors the Mudlet itemVerb table). A null verb
    // means the type has no primary use action (only examine/drop).
    var TYPE_VERB = {
        potion: "quaff", scroll: "recite", food: "eat", drink: "drink",
        weapon: "wield", armor: "wear", wand: "use", staff: "use", light: "hold",
        // `use <tome>` learns the recipe/skill it holds; `draw <deck>` pulls a
        // card from the Fateweaver's Deck. Both resolve from inventory.
        tome: "use", deck: "draw"
    };
    var TYPE_VERB_LABEL = {
        quaff: "Quaff", recite: "Recite", eat: "Eat", drink: "Drink",
        wield: "Wield", wear: "Wear", use: "Use", hold: "Hold", draw: "Draw"
    };
    // Consumable types the action bar can pin (a slot generalizes from
    // skill-only to skill-or-item). Each has a use verb (TYPE_VERB) and a
    // game-icons glyph picked by type at pin time; a pinned item slot tracks
    // its live count by vnum against Char.Inventory and greys out at zero.
    var PIN_TYPES = { potion: 1, scroll: 1, wand: 1, staff: 1, food: 1, drink: 1, tome: 1, deck: 1 };
    // Item type → game-icons glyph (all names ship in the sprite; see
    // SPRITE_ICONS). Unmapped types fall back to the name heuristic.
    var TYPE_ICON = {
        potion: "health-potion", scroll: "scroll-unfurled", wand: "fairy-wand",
        staff: "wizard-staff", drink: "water-drop", tome: "spell-book"
    };

    // An affect within this many seconds of dropping is "soon": its ambient
    // self-affect tile shows a countdown chip and pulses, its Tracked Spells
    // row warms, and the phone dock raises an alarm dot. Below the threshold
    // the surface stays quiet, so a quest group's long buffs are a bare row.
    var AFFECT_SOON = 60;

    // ------------------------------------------------------------------
    // Helpers
    // ------------------------------------------------------------------
    function loadSet(key) {
        var s = {};
        try {
            var arr = JSON.parse(localStorage.getItem(key));
            if (Array.isArray(arr)) arr.forEach(function (k) { if (typeof k === "string") s[k] = true; });
        } catch (e) {}
        return s;
    }
    function saveSet(key, s) {
        try { localStorage.setItem(key, JSON.stringify(Object.keys(s))); } catch (e) {}
    }
    function loadMap(key) {
        try { var m = JSON.parse(localStorage.getItem(key)); if (m && typeof m === "object" && !Array.isArray(m)) return m; } catch (e) {}
        return {};
    }
    function saveMap(key, m) { try { localStorage.setItem(key, JSON.stringify(m)); } catch (e) {} }
    // Read a persisted single-choice pref, falling back to a default unless the
    // stored value is one of the allowed keys (guards against stale/renamed prefs).
    function loadChoice(key, allowed, dflt) {
        try { var v = localStorage.getItem(key); if (v != null && allowed.indexOf(v) !== -1) return v; } catch (e) {}
        return dflt;
    }

    // A slot holds a skill (a string key) OR a pinned item (an object with a
    // keyword command). Item slots let the bar fire consumables — quaff a
    // potion, recite a scroll — with a live count and a type-picked glyph.
    function isItemSlot(v) { return !!(v && typeof v === "object" && v.item && typeof v.cmd === "string"); }
    function normalizeSlot(x) {
        if (typeof x === "string" && x) return x;
        if (isItemSlot(x)) return {
            item: true, cmd: String(x.cmd), vnum: (x.vnum != null ? Number(x.vnum) : null),
            otype: String(x.otype || ""), name: String(x.name || ""), icon: String(x.icon || "")
        };
        return null;
    }

    // Action-bar slots persist as an array of skill keys / item objects (null =
    // empty). On first run we migrate the legacy unordered favorites set into
    // ordered slots so a returning player keeps their pins.
    function loadSlots() {
        try {
            var raw = localStorage.getItem("ishar.slots");
            if (raw != null) {
                var a = JSON.parse(raw);
                if (Array.isArray(a)) return a.slice(0, SLOT_MAX).map(normalizeSlot);
            }
            var fav = JSON.parse(localStorage.getItem("ishar.favs"));
            if (Array.isArray(fav)) {
                var m = fav.filter(function (x) { return typeof x === "string" && x; })
                           .map(function (x) { return x.toLowerCase(); }).slice(0, SLOT_MAX);
                localStorage.setItem("ishar.slots", JSON.stringify(m));
                return m;
            }
        } catch (e) {}
        return [];
    }
    function slotsArray() { return slots.map(function (x) { return x || null; }); }
    function writeSlotsCache() {
        try { localStorage.setItem("ishar.slots", JSON.stringify(slotsArray())); } catch (e) {}
    }
    // A slot edit: cache locally (the guest fallback + a fast reconnect paint)
    // and, when signed in, mirror the active character's bar to the server.
    function saveSlots() { writeSlotsCache(); pushBar(); }
    function slotKeyOf(s) { return nameOf(s && s.name).toLowerCase(); }
    function slotIndexOf(key) { for (var i = 0; i < slots.length; i++) if (slots[i] === key) return i; return -1; }
    function onBar(key) { return slotIndexOf(key) !== -1; }
    function firstEmptySlot() { for (var i = 0; i < SLOT_MAX; i++) if (!slots[i]) return i; return -1; }
    // Find a pinned item slot: by vnum when both carry one (the game's stable
    // item identity), else by its exact command.
    function itemSlotIndex(vnum, cmd) {
        for (var i = 0; i < slots.length; i++) {
            var v = slots[i];
            if (!isItemSlot(v)) continue;
            if (vnum != null && v.vnum != null) { if (v.vnum === vnum) return i; }
            else if (cmd != null && v.cmd === cmd) return i;
        }
        return -1;
    }
    // The slot glyph for an item: by type (the spec), else the name heuristic.
    function itemIcon(otype, name) {
        return hasIcon(TYPE_ICON[otype]) ? TYPE_ICON[otype] : heuristicIcon({ name: name });
    }
    // The human "1..0" label for a slot index on its page.
    function slotLabel(i) { var n = (i % SLOTS_PER_PAGE) + 1; return n === 10 ? "0" : String(n); }
    function pageOfIndex(i) { return Math.floor(i / SLOTS_PER_PAGE); }
    function anyAssigned() { for (var i = 0; i < slots.length; i++) if (slots[i]) return true; return false; }

    // Pin/unpin a skill on the bar (toggle its presence).
    function toggleSlot(name) {
        var key = nameOf(name).toLowerCase();
        var cur = slotIndexOf(key);
        if (cur !== -1) { slots[cur] = null; }
        else { var e = firstEmptySlot(); if (e !== -1) slots[e] = key; else if (slots.length < SLOT_MAX) slots.push(key); else return; }
        saveSlots(); afterSlotChange();
    }
    // Drop a skill key onto an explicit slot index (menu "Assign to slot N").
    function assignSlot(idx, key) {
        if (idx < 0 || idx >= SLOT_MAX || !key) return;
        var cur = slotIndexOf(key);
        var occupant = slots[idx] || null;
        if (cur !== -1) slots[cur] = occupant;   // swap if the source was already on the bar
        slots[idx] = key;
        saveSlots(); afterSlotChange();
    }
    // Move a slot's content (skill or item) to another index, swapping any
    // occupant back. Index-based, so it moves an item slot without the
    // skill-key identity assignSlot relies on (drag + tap-to-swap).
    function swapSlots(from, to) {
        if (from === to || from < 0 || to < 0 || to >= SLOT_MAX) return;
        var tmp = slots[to] || null;
        slots[to] = slots[from] || null;
        slots[from] = tmp;
        saveSlots(); afterSlotChange();
    }
    function clearSlot(idx) { if (slots[idx]) { slots[idx] = null; saveSlots(); afterSlotChange(); } }
    // Nudge a slot left/right within the bar (swaps with the neighbour).
    function moveSlot(idx, dir) {
        var j = idx + dir;
        if (j < 0 || j >= SLOT_MAX) return;
        var tmp = slots[idx]; slots[idx] = slots[j] || null; slots[j] = tmp;
        saveSlots(); afterSlotChange();
    }
    // Pin a consumable to the first free slot (or append). ds carries the row's
    // target/type/vnum/name; the verb is chosen by type, the glyph too.
    function pinItem(ds) {
        var verb = TYPE_VERB[ds.otype];
        if (!verb || !PIN_TYPES[ds.otype]) return;
        var cmd = verb + " " + ds.target;
        if (itemSlotIndex(ds.vnum, cmd) !== -1) return;   // already pinned
        var obj = { item: true, cmd: cmd, vnum: (ds.vnum != null ? ds.vnum : null),
                    otype: ds.otype, name: ds.name || ds.target, icon: itemIcon(ds.otype, ds.name) };
        var e = firstEmptySlot();
        if (e !== -1) slots[e] = obj;
        else if (slots.length < SLOT_MAX) slots.push(obj);
        else return;   // bar full
        saveSlots(); afterSlotChange();
    }
    function unpinItem(ds) {
        var verb = TYPE_VERB[ds.otype];
        var idx = itemSlotIndex(ds.vnum, verb ? verb + " " + ds.target : null);
        if (idx === -1) return;
        slots[idx] = null; saveSlots(); afterSlotChange();
    }
    function togglePin(ds) {
        var verb = TYPE_VERB[ds.otype];
        if (itemSlotIndex(ds.vnum, verb ? verb + " " + ds.target : null) !== -1) unpinItem(ds);
        else pinItem(ds);
    }
    // Repaint after any slot mutation: the bar, and the surfaces that show
    // pin state (the Abilities ★, the Bags/Gear pin chips).
    function afterSlotChange() { renderHotbar(); renderAbilities(); renderInventory(); renderEquipment(); }

    // ------------------------------------------------------------------
    // Per-character bar sync (isharmud/ishar-web#167)
    // ------------------------------------------------------------------
    // One-time migration guard: the character in play when this shipped keeps
    // the browser's existing bar; every other character starts from its own
    // server bar (empty until customized), instead of inheriting this one.
    function barMigrated() {
        try { return localStorage.getItem("ishar.barMigrated") === "1"; } catch (e) { return false; }
    }
    function markBarMigrated() {
        try { localStorage.setItem("ishar.barMigrated", "1"); } catch (e) {}
    }

    // keepalive lets an in-flight save outlive the page (a pin made moments
    // before the tab closes still lands), so the server never ends up behind
    // the localStorage cache the next load reads from.
    function postBar(name, arr) {
        fetch(barCfg.url, {
            method: "POST", credentials: "same-origin", keepalive: true,
            headers: { "Content-Type": "application/json", "X-CSRFToken": barCfg.csrf },
            body: JSON.stringify({ character: name, slots: arr })
        }).catch(function () {});
    }
    // Send any debounced save now — before switching characters (so it saves
    // under the right name) and on page hide (so a last edit isn't lost).
    function flushBar() {
        if (barSaveTimer) { clearTimeout(barSaveTimer); barSaveTimer = null; }
        if (barPending) { postBar(barPending.name, barPending.slots); barPending = null; }
    }
    // Debounced mirror of the active character's bar to the server. A no-op
    // for guests and before Char.Status names the character. The pending
    // snapshot is captured now, so a save can't pick up a later character's
    // slots when it fires.
    function pushBar() {
        if (!barCfg.authed || !barCfg.url || !barChar) return;
        barPending = { name: barChar, slots: slotsArray() };
        if (barSaveTimer) clearTimeout(barSaveTimer);
        barSaveTimer = setTimeout(flushBar, 600);
    }

    // Char.Status named the character in play. On a change, load that
    // character's server bar in place of the last one's. A character with no
    // server bar yet inherits the browser's pre-migration bar exactly once
    // (see barMigrated), then starts empty.
    function onCharacter(name) {
        name = String(name || "").trim();
        if (!name || !barCfg.authed || !barCfg.url || name === barChar) return;
        flushBar();   // persist the previous character's pending edit first
        barChar = name;
        var seq = ++barSeq;
        fetch(barCfg.url + "?character=" + encodeURIComponent(name), { credentials: "same-origin" })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (data) {
                if (seq !== barSeq || !data) return;   // a newer character superseded this load
                if (data.found && Array.isArray(data.slots)) {
                    slots = data.slots.map(normalizeSlot);
                    markBarMigrated();
                    writeSlotsCache();
                    afterSlotChange();
                } else if (!barMigrated() && anyAssigned()) {
                    markBarMigrated();
                    postBar(name, slotsArray());   // one-time seed from the browser's bar
                } else {
                    markBarMigrated();
                    slots = [];
                    writeSlotsCache();
                    afterSlotChange();
                }
            })
            .catch(function () {});
    }

    // ------------------------------------------------------------------
    // Skill icons (game-icons.net, CC BY 3.0, self-hosted sprite)
    // ------------------------------------------------------------------
    // The game sends no icon metadata, so we map client-side: a user override
    // wins, else the first keyword rule to match the (color-stripped, lowercased)
    // skill name, else a type/category fallback. This SAME table is mirrored by
    // scratchpad/iconset.js, which the sprite generator reads — every name below
    // is guaranteed present in game-icons.svg.
    var ICON_RULES = [
        [/fireball|meteor|fire ?storm|flame ?strike|firewall/, "fireball"],
        [/frost ?fire/, "frostfire"],
        [/fire|flame|flaming|burn|blaz|inferno|pyro|scorch|ignit|ember|cinder|combust/, "fire"],
        [/blizzard|snow/, "snowflake-1"],
        [/ice|frost|freez|cold|glaci|chill|hail|winter|rime|frigid/, "ice-bolt"],
        [/chain ?light/, "chain-lightning"],
        [/storm|tempest/, "lightning-storm"],
        [/lightn|shock|thunder|electr|volt|spark|static|arc\b/, "lightning-arc"],
        [/acid|corros|melt|dissolve/, "acid"],
        [/disease|plague|infect|\brot\b|pestilence|contagi|fester/, "poison-cloud"],
        [/poison|venom|toxic|toxin|noxious|virulen/, "poison-bottle"],
        [/water|wave|tide|aqua|drown|tsunami|deluge|torrent/, "water-drop"],
        [/tornado|cyclone|whirlwind|vortex|hurricane/, "tornado"],
        [/wind|\bair\b|gust|gale|breeze|zephyr/, "wind-hole"],
        [/earth|stone|\brock\b|quake|boulder|tremor|seismic|granite/, "earth-crack"],
        [/regen|rejuven|regrow|sustain/, "regeneration"],
        [/heal|cure|mend|renew|restor|recover|salv|remedy|soothe/, "healing"],
        [/resurrect|revive|raise dead|\blife\b|vitalit|\bres\b/, "caduceus"],
        [/bless|blessing|benedict|\bboon\b/, "prayer"],
        [/holy|divine|sacred|consecrat|sanctif|celestial|righteous|hallow/, "holy-symbol"],
        [/\bsun\b|sunlight|radian|dawn|solar|lumin|\bglow\b/, "sunbeams"],
        [/curse|hex|doom|blight|wither|decay|afflict|malediction/, "cursed-star"],
        [/necro|death|\bdead\b|grave|corpse|\bsoul\b|drain|siphon|leech|vampir|\breap/, "death-skull"],
        [/dark|shadow|night|umbral|gloom|\bblack\b/, "evil-wings"],
        [/fear|terror|horror|dread|panic|scare|fright/, "spectre"],
        [/mind|psych|psion|charm|dominat|hypno|mesmer|confus|sleep|slumber|daze|beguile|enthrall/, "psychic-waves"],
        [/stone ?skin|bark ?skin|iron ?skin/, "aura"],
        [/sanctuar|globe|barrier|\bward\b|aegis|bulwark/, "energy-shield"],
        [/armor|armour|\bplate\b|carapace|\bhide\b|toughness|hardskin/, "armor-vest"],
        [/shield|protect|\bguard\b|defen|shelter/, "shield"],
        [/haste|speed|swift|quick|celerity|hasten|fleet|nimble/, "sprint"],
        [/\bfly\b|levit|feather|soar|\bwing/, "angel-wings"],
        [/teleport|blink|recall|\bgate\b|dimension|translocat|portal/, "magic-gate"],
        [/summon|conjur|beckon/, "portal"],
        [/detect|scry|\bsense\b|reveal|truesight|identif|locate|farsight|clairvoy|augury/, "all-seeing-eye"],
        [/invis|vanish|shroud|unseen/, "invisible"],
        [/hide|sneak|stealth|camoufl|prowl|conceal/, "hidden"],
        [/backstab|assassin|ambush|garrote/, "stiletto"],
        [/steal|pick ?pocket|pilfer|thiev|filch|purloin|palm/, "plain-dagger"],
        [/dual|whirl|flurry|\bcombo\b|multi ?(hit|attack)|barrage/, "crossed-swords"],
        [/slash|slice|cleav|\bhack\b|\brend\b|lacerat/, "saber-slash"],
        [/sword|blade|parry|riposte|fenc|thrust|pierce|\bstab\b|impale|lunge|skewer/, "pointy-sword"],
        [/\baxe\b|chop|\bhew\b/, "sharp-axe"],
        [/hammer|\bmace\b|blunt|smash|crush|\bmaul\b|pound|pulver/, "flat-hammer"],
        [/bash|\bslam\b|shatter/, "shield-reflect"],
        [/spear|lance|polearm|halberd|\bpike\b|javelin|glaive/, "spear-hook"],
        [/crossbow/, "crossbow"],
        [/\bbow\b|arrow|shoot|archer|ranged|volley|snipe|marksman|fletch/, "pocket-bow"],
        [/dagger|knife|\bdirk\b/, "plain-dagger"],
        [/kick|roundhouse|stomp/, "high-kick"],
        [/punch|\bjab\b|fist|martial|brawl|pummel|uppercut|\bstrike\b/, "punch"],
        [/dodge|evade|deflect|\bblock\b/, "vibrating-shield"],
        [/rage|berserk|fury|frenzy|enrage|bloodlust|\bwrath\b/, "muscle-up"],
        [/shout|\byell\b|war ?cry|battle ?cry|\broar\b|\bhowl\b|bellow|scream|taunt/, "sonic-shout"],
        [/disarm|\btrip\b|feint|sunder|\bbreak\b/, "sword-clash"],
        [/thorn|\bvine\b|entangle|\broot\b|bramble/, "thorny-vine"],
        [/nature|\bplant\b|druid|grove|forest|\bbloom\b|sprout|\bseed\b/, "sprout"],
        [/\bleaf\b|petal|pollen|\bspore/, "leaf-swirl"],
        [/beast|animal|\bpet\b|companion|\btame\b|feral/, "wolf-howl"],
        [/\bwolf\b|\bbear\b|\bhawk\b|falcon|serpent/, "beast-eye"],
        [/\bclaw|talon|\bbite\b|\bfang/, "claw-slashes"],
        [/bleed|hemorrh|\bwound\b|\bgash\b/, "bleeding-wound"],
        [/\bbone\b|skeleton|marrow/, "broken-bone"],
        [/enchant|imbue|inscri|\brune\b|glyph|sigil|empower|augment/, "rune-stone"],
        [/brew|alchem|potion|distil|concoct|elixir|philter/, "bubbling-flask"],
        [/forge|smith|anvil|temper|reforge/, "anvil"],
        [/craft|\bmake\b|create|\bbuild\b|construct|assemble|fashion/, "hammer-nails"],
        [/\bsew\b|tailor|weav|stitch|\bknit\b|leatherwork/, "sewing-needle"],
        [/\bmine\b|\bdig\b|excavat|prospect|\bore\b/, "gold-nuggets"],
        [/cook|bake|roast/, "cauldron"],
        [/\bgem\b|jewel|crystal|prism|facet/, "gems"],
        [/scroll|scribe|transcri/, "scroll-unfurled"],
        [/meditat|focus|concentrat|trance|commune|contemplat|\bcenter\b/, "meditation"],
        [/spell ?book|\bstudy\b|\blore\b|grimoire|\btome\b|research/, "spell-book"],
        [/track|hunt|forage|surviv|scout|\btrail\b/, "footsteps"],
        [/magic|arcane|mystic|arcana|sorcer|wizard|\bmana\b|\bspell\b/, "magic-swirl"]
    ];
    function iconFallback(s) {
        var t = s.type, c = s.category;
        if (t === "craft") return "hammer-nails";
        if (t === "enchant") return "rune-stone";
        if (t === "passive") return "aura";
        if (t === "spell") return c === "damage" ? "magic-swirl" : c === "heal" ? "healing" : "sparkles";
        if (t === "skill") return c === "damage" ? "crossed-swords" : c === "heal" ? "bandage-roll" : "sword-brandish";
        return "round-star";
    }
    // The manual icon picker palette (themed groups). Every name ships in the sprite.
    var ICON_PALETTE = [
        ["Fire", ["fire", "fireball", "fire-bomb", "flaming-arrow", "celebration-fire", "burning-skull", "fire-ray"]],
        ["Ice & water", ["ice-bolt", "frozen-orb", "snowflake-1", "ice-cube", "frostfire", "water-drop"]],
        ["Storm & air", ["lightning-arc", "lightning-storm", "chain-lightning", "lightning-helix", "tornado", "wind-hole"]],
        ["Earth", ["earth-crack", "rock", "stone-spear"]],
        ["Poison & death", ["poison-bottle", "poison-gas", "poison-cloud", "acid", "acid-blob", "death-skull", "skull-crossed-bones", "crossed-bones", "cursed-star", "death-zone"]],
        ["Arcane", ["magic-swirl", "sparkles", "star-swirl", "wizard-staff", "magic-palm", "fairy-wand", "magick-trick", "rune-stone"]],
        ["Holy & shadow", ["holy-symbol", "sunbeams", "sun", "angel-wings", "prayer", "sun-priest", "evil-wings", "spectre", "psychic-waves"]],
        ["Healing", ["healing", "health-potion", "heart-plus", "first-aid-kit", "bandage-roll", "caduceus", "life-support", "holy-water", "health-normal", "heart-bottle", "regeneration", "meditation"]],
        ["Defense", ["shield", "checked-shield", "edged-shield", "armor-vest", "aura", "magic-shield", "energy-shield", "barrier", "shield-reflect", "vibrating-shield"]],
        ["Blades & weapons", ["pointy-sword", "sword-wound", "sword-brandish", "crossed-swords", "broadsword", "saber-slash", "sword-clash", "sharp-axe", "battle-axe", "flat-hammer", "gavel", "spear-hook", "thrown-spear", "pocket-bow", "high-shot", "crossbow", "plain-dagger", "stiletto", "bone-knife"]],
        ["Unarmed & fury", ["fist", "punch", "punch-blast", "high-kick", "boot-stomp", "muscle-up", "biceps", "sonic-shout"]],
        ["Stealth & travel", ["hidden", "ninja-mask", "cloak", "invisible", "sprint", "run", "walking-boot", "footsteps", "eye-target", "magnifying-glass", "all-seeing-eye", "sight-disabled", "portal", "teleport", "magic-gate"]],
        ["Nature & beast", ["sprout", "leaf-swirl", "thorny-vine", "vine-whip", "wolf-howl", "beast-eye", "claw-slashes", "bleeding-wound", "broken-bone"]],
        ["Craft & enchant", ["hammer-nails", "anvil", "anvil-impact", "blacksmith", "gears", "sewing-needle", "cauldron", "bubbling-flask", "potion-ball", "drink-me", "mortar", "gold-nuggets", "gems", "crystal-shine", "scroll-unfurled", "spell-book", "open-book"]],
        ["Creatures & forms", ["dragon-head", "dragon-breath", "tiger-head", "monkey", "eagle-head", "raven", "owl", "tortoise", "boar", "octopus", "cobra", "snake", "bear-head", "totem-head"]],
        ["Mind, time & spirit", ["brain", "third-eye", "psychic-waves", "hourglass", "burning-embers", "feathered-wing", "magic-portal", "shadow-follower", "prayer-beads", "templar-shield", "trident"]],
        ["Generic", ["round-star", "sparkles", "gears"]]
    ];
    // The set of icon names that actually ship in the sprite (derived from the
    // same rules/palette the generator reads), so a stale override, a curated-map
    // typo, or a future server value can be validated before it renders blank.
    var SPRITE_ICONS = (function () {
        var set = {};
        ICON_RULES.forEach(function (r) { set[r[1]] = true; });
        ["hammer-nails", "rune-stone", "aura", "magic-swirl", "healing", "sparkles",
         "crossed-swords", "bandage-roll", "sword-brandish", "round-star"].forEach(function (n) { set[n] = true; });
        ICON_PALETTE.forEach(function (g) { g[1].forEach(function (n) { set[n] = true; }); });
        return set;
    })();
    function hasIcon(n) { return !!(n && SPRITE_ICONS[n]); }

    // The keyword heuristic — the client-side fallback when nothing more
    // authoritative names the icon.
    function heuristicIcon(s) {
        var nm = nameOf(s.name).toLowerCase();
        for (var i = 0; i < ICON_RULES.length; i++) if (ICON_RULES[i][0].test(nm)) return ICON_RULES[i][1];
        return iconFallback(s);
    }
    // The standardized icon every player inherits, before any personal override.
    // Precedence: server-provided (future Char.Skills `icon` field, the eventual
    // authority) → the curated id-keyed map shipped by the site → keyword
    // heuristic → type/category fallback. See the 2026-07-16 decision.
    function standardIcon(s) {
        if (hasIcon(s.icon)) return s.icon;
        var cur = curatedIcons[slotKeyOf(s)];   // curated map keyed by normalized name
        if (hasIcon(cur)) return cur;
        return heuristicIcon(s);
    }
    // The final icon for a skill: a personal pick wins over everything, else the
    // standardized icon above.
    function iconName(s) {
        var ov = iconOverrides[slotKeyOf(s)];
        return hasIcon(ov) ? ov : standardIcon(s);
    }
    // Build an <svg><use> referencing the sprite. `name` is a fixed vocabulary
    // (rules/palette/fallback), but sanitize anyway so a stray value can't smuggle
    // markup into the href.
    function iconSvg(name, cls) {
        name = String(name || "").replace(/[^a-z0-9-]/g, "");
        var svg = document.createElementNS(SVGNS, "svg");
        svg.setAttribute("class", cls || "gi");
        svg.setAttribute("viewBox", "0 0 512 512");
        svg.setAttribute("aria-hidden", "true");
        var use = document.createElementNS(SVGNS, "use");
        var href = spriteUrl + "#gi-" + name;
        use.setAttributeNS(XLINKNS, "xlink:href", href);
        use.setAttribute("href", href);
        svg.appendChild(use);
        return svg;
    }

    // Build an <svg><use> referencing the self-hosted Bootstrap Icons sprite
    // (the same sprite the page chrome uses via {% bi %}). `name` is a fixed
    // vocabulary from this file, but sanitize anyway so a stray value can't
    // smuggle markup into the href. The symbol carries its own 0 0 16 16
    // viewBox, so — like {% bi %} — the wrapper sets none.
    function biSvg(name, cls) {
        name = String(name || "").replace(/[^a-z0-9-]/g, "");
        var svg = document.createElementNS(SVGNS, "svg");
        svg.setAttribute("class", cls || "bi");
        svg.setAttribute("aria-hidden", "true");
        var use = document.createElementNS(SVGNS, "use");
        var href = biUrl + "#" + name;
        use.setAttributeNS(XLINKNS, "xlink:href", href);
        use.setAttribute("href", href);
        svg.appendChild(use);
        return svg;
    }

    // DOM builder — the ONLY way data-derived nodes are created here. Values
    // reach the DOM as text/attributes, never parsed as markup.
    function el(tag, attrs, kids) {
        var n = document.createElement(tag);
        if (attrs) Object.keys(attrs).forEach(function (k) {
            var v = attrs[k];
            if (v == null || v === false) return;
            if (k === "class") n.className = v;
            else if (k === "text") n.textContent = v;
            else if (k.indexOf("on") === 0 && typeof v === "function") n.addEventListener(k.slice(2), v);
            else n.setAttribute(k, v === true ? "" : v);
        });
        if (kids != null) {
            if (!Array.isArray(kids)) kids = [kids];
            kids.forEach(function (c) {
                if (c == null || c === false) return;
                n.appendChild(typeof c === "object" ? c : document.createTextNode(String(c)));
            });
        }
        return n;
    }
    // Replace a container's children with new nodes in one shot.
    function fill(container, kids) {
        while (container.firstChild) container.removeChild(container.firstChild);
        if (kids == null) return;
        if (!Array.isArray(kids)) kids = [kids];
        kids.forEach(function (c) { if (c != null && c !== false) container.appendChild(c); });
    }

    // Strip Ishar "@x" color codes for plain HUD panels. @@ is a literal @.
    function stripColor(s) {
        if (s == null) return "";
        return String(s).replace(/@@/g, "\x00").replace(/@./g, "").replace(/\x00/g, "@");
    }
    function clamp(n, a, b) { n = Number(n) || 0; return Math.max(a, Math.min(b, n)); }
    function pct(cur, max) { max = Number(max) || 0; if (max <= 0) return 0; return clamp(Math.round((Number(cur) || 0) / max * 100), 0, 100); }
    function now() { return Date.now() / 1000; }

    function fmtDur(s) {
        if (s == null) return "";
        s = Math.floor(Number(s));
        if (s <= 0) return "—";
        if (s >= 86400) return "∞";
        if (s < 60) return s + "s";
        var m = Math.floor(s / 60), ss = s % 60;
        if (m < 60) return m + "m" + (ss < 10 ? "0" : "") + ss;
        var h = Math.floor(m / 60); m = m % 60;
        return h + "h" + (m < 10 ? "0" : "") + m;
    }

    // Build a dotted keyword target ("leather cap" -> "leather.cap"), the
    // conjunction syntax the game accepts for examine/wear/get/etc.
    function targetOf(kw) {
        if (!kw) return "";
        return String(kw).toLowerCase().split(/\s+/)
            .map(function (w) { return w.replace(/[^a-z0-9]/g, ""); })
            .filter(Boolean).join(".");
    }
    // First keyword token only (for follow/group/tell, which take a bare name).
    function firstWord(kw) {
        var t = String(kw || "").trim().split(/\s+/)[0] || "";
        return t.replace(/[^A-Za-z0-9]/g, "");
    }
    function nameOf(n) { return n == null ? "" : String(n).replace(/[\r\n']/g, "").trim(); }

    function safeCmd(c) {
        if (c == null) return "";
        // Strip the whole C0 range + DEL (not just newlines): a game-controlled
        // field (mob keyword, handle, skill name) could otherwise carry an ESC
        // that the terminal echo would interpret as an escape sequence.
        return String(c).replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    }

    function dirLabel(d) {
        return { n: "N", s: "S", e: "E", w: "W", ne: "NE", nw: "NW", se: "SE", sw: "SW" }[d] || String(d);
    }

    // The night-sky strip: Saorin (the wandering comet) then the four moons, in
    // fixed celestial order so the world bar never reflows as bodies rise and
    // set. Game.Time carries only the above-horizon moons (matching a normal
    // player's `look sky`), each keyed by `id`; a moon absent from the feed is
    // down and drawn as an unlit disc, its phase never revealed. Saorin is a
    // stub — no feed data yet — and holds its slot as an unlit comet.
    var MOON_SLOTS = [
        { id: 0, name: "Shavar",    color: "#cfd6e6" },
        { id: 1, name: "Tregalien", color: "#e8c14b" },
        { id: 2, name: "Fandaro",   color: "#6fce7a" },
        { id: 3, name: "Chenchir",  color: "#d05a5a" }
    ];
    var MOON_PHASE_GLYPH = ["○", "◔", "◑", "◕", "●", "◕", "◑", "◔"];   // new → waning crescent
    function moonGlyph(m) {
        return (typeof m.phase === "number" && m.phase >= 0 && m.phase <= 7) ? MOON_PHASE_GLYPH[m.phase] : "☽";
    }
    // Hover detail mirrors `look sky`: "Name — phase", then position · luminosity.
    function moonTip(name, m) {
        var tip = name + " — " + (m.phase_name || "up");
        var detail = [];
        if (m.position) detail.push(m.position);
        if (m.light) detail.push(m.light);
        return detail.length ? tip + "\n" + detail.join(" · ") : tip;
    }

    function completions() {
        var out = [];
        function add(w) { if (w) out.push(String(w)); }
        function addKeywords(it) {
            if (!it) return;
            String(it.keywords || "").split(/\s+/).forEach(add);
            (it.contents || []).forEach(addKeywords);
        }
        if (S.room && S.room.exits) Object.keys(S.room.exits).forEach(add);
        (S.skills || []).forEach(function (s) { add(nameOf(s.name)); });
        if (S.who && S.who.players) S.who.players.forEach(function (p) { add(stripColor(p.name)); });
        (S.occupants || []).forEach(function (o) { add(o.keyword); });
        (S.roomItems || []).forEach(addKeywords);
        (S.roomNodes || []).forEach(function (n) { String(n.keywords || "").split(/\s+/).forEach(add); });
        (S.equipment || []).forEach(addKeywords);
        if (S.inventory) {
            (S.inventory.items || []).forEach(addKeywords);
            (S.inventory.components || []).forEach(addKeywords);
        }
        return out;
    }

    // ------------------------------------------------------------------
    // GMCP dispatch
    // ------------------------------------------------------------------
    function onGmcp(name, body) {
        var data = null;
        if (body) {
            try { data = JSON.parse(body); } catch (e) { return; }
        }
        switch (name) {
            case "Char.Vitals":
                if (body === lastVitalsBody) break;
                lastVitalsBody = body;
                S.vitals = data;
                markPregame();
                updateVitals();
                // Let the page decide on HP-based notifications (damage taken /
                // low-health) — it owns the tab-visibility + settings state.
                api.onVitals(data);
                tickHotbar();          // mana/edge gates re-evaluate each pulse
                // The Abilities browser bakes the resource/position block state
                // into each row, so it must rebuild when mana or edge changes
                // (combat regen) or a skill stays greyed after you can afford it
                // (mana #1801, edge isharmud/ishar-mud#1857). Only when it's
                // actually on screen — same guard the cooldown path uses to
                // avoid rebuilding a ~400-row list off-screen.
                if (abilitiesVisible()) renderAbilities();
                break;
            case "Char.Status":
                S.status = data;
                markPregame();
                if (data && data.name) onCharacter(String(data.name));
                renderVitals(); renderTrain(); renderXp();
                // Self-name may have just landed; re-run the group leak guard if
                // an earlier Group.Update couldn't verify us (issue #162).
                if (groupPendingSelf) applyGroup(); else renderGroup();
                updateMicro();
                break;
            case "Game.Time": S.time = data; renderVitals(); break;
            case "Room.Info":
                S.room = data; renderRoom();
                // Discovery accrual, zone-graph fetch, autowalk confirmation
                // and the visibility gate all hang off this one call.
                if (mapMod) mapMod.onRoom(data);
                break;
            case "Room.Occupants": applyOccupants(data); break;
            case "Room.Contents":
                S.roomItems = (data && data.items) || [];
                S.roomNodes = (data && data.nodes) || [];
                renderOccupants();
                break;
            case "Char.Equipment":
                S.equipment = (data && data.items) || []; renderEquipment(); renderInventory(); updateMicro();
                tickHotbar();   // worn-container contents count toward pinned-item stock
                // Craftable-now marks join against carried items.
                if (overlayVisible("professions")) renderProfessions();
                break;
            case "Char.Inventory":
                S.inventory = data; renderInventory(); renderEquipment(); updateMicro();
                tickHotbar();   // pinned-item slots track their live count from here
                if (overlayVisible("professions")) renderProfessions();
                break;
            case "Char.Train": S.train = data; renderTrain(); renderXp(); updateMicro(); break;
            case "Char.Affects": S.affects = data; stampAffectExpiry(data); renderSelfAffects(); renderTracked(); break;
            case "Group.Update":
                S.groupRaw = data; applyGroup();
                updateAttack();   // the ✚ chip tracks who is grouped and here
                break;
            case "Char.Death":
                if (mapMod && mapMod.onDeath) mapMod.onDeath(data);
                break;
            case "Char.Who": S.who = data; renderWho(); updateMicro(); break;
            case "Char.Skills": S.skills = (data && data.skills) || []; renderHotbar(); renderAbilities(); updateMicro(); break;
            case "Char.Professions": applyProfessions(data); break;
            case "Char.Recipes": S.recipes = (data && data.recipes) || []; renderProfessions(); break;
            case "Char.Craft": applyCraft(data); break;
            case "Char.Quests": applyQuests(data); break;
            case "Char.Season": applySeason(data); break;
            case "Char.Achievements": applyAchievements(data); break;
            case "Char.Settings": applySettings(data); break;
            case "Room.QuestMarkers":
                S.questMarkers = data;
                if (mapMod && mapMod.onQuestMarkers) mapMod.onQuestMarkers(data);
                break;
            case "Char.Cooldowns":
                applyCooldowns(data); tickHotbar();
                // The Abilities browser can be ~400 rows; only rebuild it for a
                // cooldown tick when it's actually on screen.
                if (abilitiesVisible()) renderAbilities();
                break;
            case "Comm.Channel": {
                var entry = pushChat(data);
                if (entry) {
                    appendChat(entry);
                    if (!chatVisible()) markChatUnread(true);
                    api.onComm(entry.channel, entry.text);
                }
                break;
            }
            case "Admin.Caps":
                // {"level":0} is the game's de-level clear: wipe every admin
                // surface, not just the caps — stale staff data must not
                // survive on a now-mortal client.
                S.adminCaps = (data && Number(data.level) >= 21) ? data : null;
                if (!S.adminCaps) {
                    S.builder = null; S.whoExtra = null; S.zones = null;
                    S.adminPanel = null; S.adminStat = null;
                }
                retierAdmin(); renderAdminStrip(); renderWho(); updateMicro();
                break;
            case "Admin.Builder":
                S.builder = data; renderAdminStrip();
                // Current-zone highlight in the Zones panel follows the strip.
                if (overlayVisible("zones")) renderZones();
                break;
            case "Admin.Zones":
                S.zones = data;
                // Snapshot time anchors the client-side regen countdowns.
                if (S.zones) S.zones._at = Date.now();
                if (overlayVisible("zones")) renderZones();
                updateMicro();
                break;
            case "Admin.Panel":
                S.adminPanel = data;
                if (overlayVisible("admin")) renderAdminPanel();
                updateMicro();
                break;
            case "Admin.Stat":
                S.adminStat = data;
                updateMicro();
                if (overlayVisible("inspect")) renderInspector();
                // Pop only for a live frame — the player just asked for it.
                else if (!replayingNow && data) toggleOverlay("inspect");
                break;
            case "Admin.WhoExtra":
                applyWhoExtra(data);
                break;
            default: break;
        }
    }

    // ------------------------------------------------------------------
    // Admin tier (Admin.* staff feeds — isharmud/ishar-mud#1888)
    // ------------------------------------------------------------------
    function adminLevel() {
        return (S.adminCaps && Number(S.adminCaps.level)) || 0;
    }
    // The client-side gate for admin UI. Cosmetic only: every action is a
    // plain-text command the game's own level gates re-validate.
    function adminCap(name) {
        return adminLevel() >= 21 &&
            !!(S.adminCaps.caps && S.adminCaps.caps[name]);
    }
    // The admin profile: one root class swaps the ambient chrome (attack
    // cluster, XP strip, hotbar → admin strip) and re-shapes the persistent
    // tier — Group/Tracked die, Who docks into the right column
    // (decisions.md 2026-07-28 + amendment).
    function retierAdmin() {
        var admin = adminLevel() >= 21;
        if (!dom.app) return;
        dom.app.classList.toggle("hud-admin", admin);
        if (dom.adminstrip) dom.adminstrip.hidden = !admin;
        placePanels();
        // A sheet whose panel the profile just removed would strand an
        // empty surface; the launchers resync via availability.
        if (admin && (sheetName === "group" || sheetName === "tracked")) setSheet(null);
        renderWho();
        updateMicro();
    }
    function applyWhoExtra(data) {
        var byName = null;
        ((data && data.players) || []).forEach(function (p) {
            if (!p || !p.name) return;
            (byName = byName || {})[String(p.name).toLowerCase()] = p;
        });
        S.whoExtra = byName;
        renderWho();
    }
    function whoExtraFor(name) {
        return (S.whoExtra && S.whoExtra[String(name || "").toLowerCase()]) || null;
    }
    function fmtIdle(secs) {
        secs = Number(secs) || 0;
        if (secs < 60) return secs + "s";
        if (secs < 3600) return Math.floor(secs / 60) + "m";
        return Math.floor(secs / 3600) + "h" + Math.floor((secs % 3600) / 60) + "m";
    }
    function renderAdminStrip() {
        if (!dom.adminstrip) return;
        if (adminLevel() < 21) { fill(dom.adminstrip, []); return; }
        var kids = [];
        kids.push(el("span", { class: "adm-pill", text: S.adminCaps.label || ("L" + adminLevel()) }));

        // The live `set o` target — the one line a builder glances at
        // constantly. Tap prefills `set o ` ready for the field.
        var t = S.builder && S.builder.set_o;
        if (t) {
            kids.push(el("button", {
                class: "adm-target" + (t.permitted === false ? " adm-target--denied" : ""),
                "data-prefill": "set o ",
                title: t.permitted === false
                    ? "set o target (no permission for this vnum)"
                    : "set o target — tap to prefill `set o `"
            }, [
                el("span", { class: "adm-vnum", text: "#" + t.vnum }),
                el("span", { class: "adm-name", text: " " + stripColor(t.name || t.keyword || "") })
            ]));
        } else {
            kids.push(el("span", { class: "adm-target adm-target--empty", text: "set o: nothing carried" }));
        }

        var z = S.builder && S.builder.zone;
        if (z) {
            kids.push(el("span", { class: "adm-zone", text: z.name + " (" + z.id + ")" }));
        }
        fill(dom.adminstrip, kids);
    }
    // Staff context actions for a who-list player. Every row is gated by
    // Admin.Caps; destructive ones arm a confirm tap first. Ban only ever
    // prefills — the duration is typed, never defaulted.
    function whoAdminActions(name, extra) {
        var nm = firstWord(name);
        var acts = [];
        if (adminCap("stat")) acts.push({ label: "Stat", cmd: "stat " + nm });
        if (adminCap("goto")) acts.push({ label: "GoTo", cmd: "goto " + nm });
        if (extra && extra.room_vnum && adminCap("goto")) {
            acts.push({ label: "GoTo room #" + extra.room_vnum, cmd: "goto " + extra.room_vnum });
        }
        if (adminCap("snoop")) acts.push({ label: "Snoop", cmd: "snoop " + nm, confirm: true, danger: true });
        if (adminCap("trans")) acts.push({ label: "Trans here", cmd: "trans " + nm, confirm: true, danger: true });
        if (adminCap("bolt")) acts.push({ label: "Bolt", cmd: "bolt " + nm, confirm: true, danger: true });
        if (adminCap("bounty")) acts.push({ label: "Bounty…", prefill: "bounty " + nm + " " });
        if (adminCap("ban")) {
            var acct = extra && extra.account ? firstWord(extra.account) : "";
            acts.push({ label: acct ? "Ban " + acct + "…" : "Ban…",
                        prefill: "ban " + (acct ? acct + " " : "") });
        }
        return acts;
    }

    function applyCooldowns(data) {
        var prevExp = S.cooldownExpiry || {};
        var prevTot = S.cooldownTotal || {};
        S.cooldownExpiry = {};
        S.cooldownTotal = {};
        S.usable = (data && data.usable) || {};
        var list = (data && data.cooldowns) || [];
        var t = now();
        for (var i = 0; i < list.length; i++) {
            var id = list[i].id, rem = Number(list[i].remaining) || 0;
            S.cooldownExpiry[id] = t + rem;
            // Total duration for the radial sweep: the game only sends `remaining`,
            // so we take the first value seen this episode as the full length. If
            // the id was already cooling, keep the earlier (larger) total so the
            // ring keeps draining smoothly rather than snapping to a new full.
            S.cooldownTotal[id] = (prevExp[id] && prevExp[id] > t && prevTot[id]) ? prevTot[id] : rem;
        }
    }

    // Stamp each affect's absolute expiry once, when the feed arrives.
    function stampAffectExpiry(a) {
        if (!a) return;
        var t = now();
        ["buffs", "maintained", "debuffs"].forEach(function (k) {
            (a[k] || []).forEach(function (x) { x._expiry = t + (Number(x.duration) || 0); });
        });
    }

    function pushChat(d) {
        if (!d) return null;
        var entry = { channel: d.channel || "", text: stripColor(d.text || "") };
        S.chat.push(entry);
        if (S.chat.length > CHAT_MAX) S.chat.shift();
        return entry;
    }

    // ------------------------------------------------------------------
    // Vitals (hot path — kept in-place, unchanged behaviour)
    // ------------------------------------------------------------------
    var lastVitalsBody = null;
    var vitalsCache = null;

    function vitalsShape(v) {
        return (v && v.opponent_hp_pct != null ? "t" : "")
            + (v && v.metamagic != null ? "m" : "")
            + (v && v.edge != null ? "e" : "")
            + (v && v.food != null ? "f" : "")
            + (v && v.water != null ? "w" : "");
    }

    // Hunger / thirst reserves ride the HP and MV bars (food fuels HP regen,
    // water fuels move regen — eating/drinking refill those pools). `food` and
    // `water` are a 0-100 percentage of the max reserve; the game omits them
    // when hunger/thirst doesn't apply (immortals), so the indicator is absent.
    // The state thresholds mirror the game's `score` warnings: <= PHPT/2 of the
    // pool (≈16%) is "very hungry/thirsty", <= PHPT (≈33%) is "getting…".
    function reserveState(pct) {
        if (pct == null) return "ok";
        if (pct <= 16) return "crit";
        if (pct <= 33) return "low";
        return "ok";
    }
    function reserveTitle(kind, pct) {
        var food = kind === "food";
        var word = pct == null ? "" : (pct <= 16 ? (food ? "very hungry" : "very thirsty")
            : pct <= 33 ? (food ? "getting hungry" : "getting thirsty")
            : (food ? "well fed" : "hydrated"));
        return (food ? "Food" : "Water") + " reserve: " + (pct == null ? "—" : pct + "%")
            + (word ? " — " + word : "");
    }
    // A small state-tinted icon appended to the HP (food) / MV (water) bar.
    function reserveEl(kind, pct) {
        return el("span", {
            class: "vbar-reserve " + kind,
            "data-state": reserveState(pct),
            title: reserveTitle(kind, pct),
            "aria-label": reserveTitle(kind, pct),
            role: "img"
        }, [biSvg(kind === "food" ? "apple" : "droplet-fill", "bi vbar-reserve-icon")]);
    }

    function cacheVitalsRefs() {
        vitalsCache = { shape: vitalsShape(S.vitals), bars: {}, reserves: {} };
        ["hp", "mp", "mv", "tgt", "mm", "edge"].forEach(function (cls) {
            var e = dom.vitals.querySelector(".vbar." + cls);
            if (e) vitalsCache.bars[cls] = { fill: e.querySelector(".vbar-fill"), text: e.querySelector(".vbar-text") };
        });
        ["food", "water"].forEach(function (k) {
            var e = dom.vitals.querySelector(".vbar-reserve." + k);
            if (e) vitalsCache.reserves[k] = e;
        });
    }
    function updateVitals() {
        var v = S.vitals;
        if (!vitalsCache || vitalsCache.shape !== vitalsShape(v)) { renderVitals(); return; }
        var bars = vitalsCache.bars;
        function upd(cls, cur, max) {
            var n = bars[cls];
            if (!n || !n.fill || !n.text) return;
            var has = cur !== null && cur !== undefined;
            n.fill.style.width = (has ? pct(cur, max) : 0) + "%";
            n.text.textContent = has ? cur + " / " + max : "—";
        }
        upd("hp", v ? v.hp : null, v ? v.maxhp : 0);
        upd("mp", v ? v.mp : null, v ? v.maxmp : 0);
        upd("mv", v ? v.move : null, v ? v.maxmove : 0);
        if (bars.tgt && bars.tgt.fill) {
            bars.tgt.fill.style.width = clamp(v.opponent_hp_pct, 0, 100) + "%";
            bars.tgt.text.textContent = v.opponent_hp_pct + "%";
        }
        upd("mm", v && v.metamagic != null ? v.metamagic : null, v ? v.metamagic_max : 0);
        upd("edge", v && v.edge != null ? v.edge : null, v ? v.edge_max : 0);
        updReserve("food", v && v.food != null ? v.food : null);
        updReserve("water", v && v.water != null ? v.water : null);
    }
    function updReserve(kind, pct) {
        var n = vitalsCache.reserves[kind];
        if (!n || pct == null) return;
        n.setAttribute("data-state", reserveState(pct));
        var t = reserveTitle(kind, pct);
        n.setAttribute("title", t);
        n.setAttribute("aria-label", t);
    }
    function vbar(label, cur, max, cls) {
        var has = cur !== null && cur !== undefined;
        return el("div", { class: "vbar " + cls }, [
            el("span", { class: "vbar-label", text: label }),
            el("span", { class: "vbar-track" }, [
                el("span", { class: "vbar-fill", style: "width:" + (has ? pct(cur, max) : 0) + "%" }),
                el("span", { class: "vbar-text", text: has ? cur + " / " + max : "—" })
            ])
        ]);
    }
    function renderVitals() {
        var v = S.vitals, st = S.status, tm = S.time;
        var sub = st ? ("L" + st.level + " " + st.race + " " + st["class"])
                     : (S.connected ? "awaiting character data" : "not connected");

        var hpBar = vbar("HP", v ? v.hp : null, v ? v.maxhp : 0, "hp");
        var mvBar = vbar("MV", v ? v.move : null, v ? v.maxmove : 0, "mv");
        // Food rides the HP bar, water the MV bar — that's the pool each one
        // refills. Present only when the game sends them (mortals with hunger).
        if (v && v.food != null) hpBar.appendChild(reserveEl("food", v.food));
        if (v && v.water != null) mvBar.appendChild(reserveEl("water", v.water));
        var barKids = [hpBar,
                       vbar("MP", v ? v.mp : null, v ? v.maxmp : 0, "mp"),
                       mvBar];
        if (v && v.opponent_hp_pct != null) {
            barKids.push(el("div", { class: "vbar tgt" }, [
                el("span", { class: "vbar-label", text: "Foe" }),
                el("span", { class: "vbar-track" }, [
                    el("span", { class: "vbar-fill", style: "width:" + clamp(v.opponent_hp_pct, 0, 100) + "%" }),
                    el("span", { class: "vbar-text", text: v.opponent_hp_pct + "%" })
                ])
            ]));
            // Target-of-target, derived from the Room.Occupants combat graph:
            // whether your foe is swinging at YOU or someone else is holding
            // it (the tank). Re-rendered by applyOccupants whenever an edge
            // changes; the cheap updateVitals path never touches it.
            var foe = null, onYou = 0;
            for (var fi = 0; fi < (S.occupants || []).length; fi++) {
                if (S.occupants[fi].is_your_target) foe = S.occupants[fi];
                if (S.occupants[fi].fighting_you && !S.occupants[fi].is_dead) onYou++;
            }
            if (foe) {
                if (foe.fighting_you) {
                    barKids.push(el("span", { class: "v-foe-tgt you", title: "Your target is attacking you", text: "◎ on you" }));
                } else if (foe.fighting) {
                    var tk2 = occByHandle(foe.fighting);
                    if (tk2) {
                        var tname = tk2.is_player ? firstWord(tk2.keyword) : stripColor(tk2.short_desc || tk2.keyword);
                        barKids.push(el("span", { class: "v-foe-tgt", title: "Your target is attacking them (they tank)", text: "◎ tank: " + tname }));
                    }
                }
            }
            // Attacker count — the multi-combatant tally the row-by-row "⚔
            // you" tags don't add up for you. Skipped when it would repeat
            // the "on you" chip's information (exactly one attacker = foe).
            if (onYou > 0 && !(onYou === 1 && foe && foe.fighting_you)) {
                barKids.push(el("span", { class: "v-foe-tgt you", title: "Enemies attacking you", text: "⚠ " + onYou + " on you" }));
            }
        }
        if (v && v.metamagic != null) barKids.push(vbar("MM", v.metamagic, v.metamagic_max, "mm"));
        if (v && v.edge != null) barKids.push(vbar("Edge", v.edge, v.edge_max, "edge"));

        var groups = [
            el("div", { class: "v-group v-identity" }, [
                el("span", { class: "v-sub dim", text: sub })
            ]),
            el("div", { class: "v-group v-bars" }, barKids)
        ];
        // Gold / To-level are intentionally NOT shown here — both live in the
        // Status pane, and dropping them reclaims scarce top-bar space (#1801).
        // Active default targets, so target-aware casting is legible at a glance.
        if (S.tgtHostile || S.tgtFriendly) {
            var tk = [];
            if (S.tgtHostile) tk.push(el("button", { type: "button", class: "v-tgt hostile", "data-act": "cycle-target", title: "Offensive abilities + Attack target this — tap to cycle (Alt+T)", text: "⚔ " + S.tgtHostile.desc }));
            if (S.tgtFriendly) tk.push(el("span", { class: "v-tgt friendly", title: "Beneficial abilities target this", text: "✚ " + S.tgtFriendly.desc }));
            groups.push(el("div", { class: "v-group v-targets" }, tk));
        }
        var world = el("div", { class: "v-group v-world" });
        if (tm) {
            world.appendChild(el("span", { class: "v-clock" }, [
                el("span", { class: "v-clock-time",
                    text: (tm.night ? "☾ " : "☀ ") + tm.hour12 + tm.ampm }),
                el("span", { class: "v-clock-date", text:
                    (tm.day_name ? " · " + tm.day_name : "")
                    + (tm.month_name ? ", " + tm.month_name : "")
                    + (tm.year != null ? " · Yr " + tm.year : "") })
            ]));
            if (tm.season_id != null) {
                var seasonPill = el("span", { class: "v-season overlay-opener", role: "button", tabindex: "0",
                    title: "Season & engagement details", "aria-label": "Season " + tm.season_id + " details",
                    text: "Season " + tm.season_id,
                    onclick: function () { toggleOverlay("season"); } });
                seasonPill.addEventListener("keydown", function (ev) {
                    if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); toggleOverlay("season"); }
                });
                world.appendChild(seasonPill);
            }
            var tn = S.season && S.season.tension;
            if (tn) {
                var tnText = tn.locked < 0 ? "Knots?" : "T" + tn.locked + " · " + tn.remorts + "/" + tn.summit;
                var tnPill = el("span", { class: "v-tension overlay-opener" + (tn.locked < 0 ? " asking" : ""), role: "button", tabindex: "0",
                    title: tensionPillTip(tn), "aria-label": tensionPillTip(tn), text: tnText,
                    onclick: function () { toggleOverlay("season"); } });
                tnPill.addEventListener("keydown", function (ev) {
                    if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); toggleOverlay("season"); }
                });
                world.appendChild(tnPill);
            }
            (tm.events || []).forEach(function (e) {
                world.appendChild(el("span", { class: "v-event", title: "Global event", text: "⚑ " + e.name + (e.seconds ? " (" + fmtDur(e.seconds) + ")" : "") }));
            });
            var moons = el("div", { class: "v-moons" });
            moons.appendChild(el("span", {
                class: "v-moon v-comet is-down", text: "☄",
                title: "Saorin — the wandering comet is not in the sky"
            }));
            var upById = {};
            (tm.moons || []).forEach(function (m) { if (m && m.id != null) upById[m.id] = m; });
            MOON_SLOTS.forEach(function (slot) {
                var m = upById[slot.id];
                if (m) {
                    moons.appendChild(el("span", {
                        class: "v-moon is-up", style: "color:" + slot.color,
                        title: moonTip(slot.name, m), text: moonGlyph(m)
                    }));
                } else {
                    moons.appendChild(el("span", {
                        class: "v-moon is-down", text: "●",
                        title: slot.name + " — not currently in the sky"
                    }));
                }
            });
            world.appendChild(moons);
        } else {
            world.appendChild(el("span", { class: "v-clock dim", text: "☾ —" }));
        }
        groups.push(world);
        fill(dom.vitals, groups);
        cacheVitalsRefs();
    }

    // ------------------------------------------------------------------
    // Collapsible panel header
    // ------------------------------------------------------------------
    // Every side panel opens with a header that toggles its collapsed state
    // (persisted). Optional trailing action nodes sit on the header's right.
    function panelHeader(key, title, defaultCollapsed, actions) {
        if (collapsed[key] === undefined && defaultCollapsed) collapsed[key] = true;
        var isCol = !!collapsed[key];
        // The collapse control is its own button; action buttons sit beside it
        // (never nested inside — that would be invalid, reflowed markup).
        var toggle = el("button", {
            type: "button", class: "panel-h-toggle" + (isCol ? " collapsed" : ""),
            "data-collapse": key, "aria-expanded": isCol ? "false" : "true"
        }, [
            el("span", { class: "panel-caret", "aria-hidden": "true", text: isCol ? "▸" : "▾" }),
            el("span", { class: "panel-h-title", text: title })
        ]);
        var head = el("div", { class: "panel-h" }, [toggle]);
        if (actions && actions.length) head.appendChild(el("span", { class: "panel-h-actions" }, actions));
        return head;
    }
    function isCollapsed(key) { return !!collapsed[key]; }
    function bodyIf(key, node) {
        // Return the body node, or a hidden placeholder when collapsed.
        if (isCollapsed(key)) return null;
        return node;
    }

    // ------------------------------------------------------------------
    // Room / compass rose (bottom-left on desktop; translucent overlay on
    // phones). One renderer feeds both surfaces from Room.Info.exits.
    // ------------------------------------------------------------------
    var STD_DIRS = { n: 1, s: 1, e: 1, w: 1, ne: 1, nw: 1, se: 1, sw: 1, u: 1, d: 1 };
    function exitCmd(dir) {
        // Only named exits reach here (compass cells send the bare direction).
        // "go" resolves single- and multi-word custom exit names alike; a bare
        // single-word name would be misread as a command and silently fail.
        return "go " + dir;
    }
    // Every cardinal cell is always drawn — a live button when the exit exists,
    // a greyed label when it doesn't — so the click target for a direction sits
    // at a fixed spot and never moves as you travel (Mudlet-style stable rose).
    function roseGrid(exits) {
        function cell(dir) {
            if (exits[dir] == null) return el("span", { class: "exit none", text: dirLabel(dir) });
            return el("button", { class: "exit", "data-cmd": dir, title: dir + " → " + exits[dir], text: dirLabel(dir) });
        }
        return el("div", { class: "compass" }, [
            cell("nw"), cell("n"), cell("ne"),
            cell("w"), el("span", { class: "exit hub", text: "◈" }), cell("e"),
            cell("sw"), cell("s"), cell("se")
        ]);
    }
    function renderRose(container) {
        var r = S.room, exits = (r && r.exits) || {};
        // Up/Down are also always drawn (greyed when absent), same stability
        // guarantee as the cardinal grid.
        var ud = ["u", "d"].map(function (dir) {
            var lbl = dir === "u" ? "↑ Up" : "↓ Down";
            if (exits[dir] != null) return el("button", { class: "exit ud", "data-cmd": dir, text: lbl });
            return el("span", { class: "exit ud none", text: lbl });
        });
        var named = [];
        Object.keys(exits).forEach(function (k) {
            if (!STD_DIRS[k]) named.push(el("button", { class: "exit named", "data-cmd": exitCmd(k), text: k }));
        });
        // The named row is always present (a reserved, min-height strip) so a
        // room with named exits and one without don't change the pane height
        // and shift the fixed compass on the bottom-pinned desktop layout.
        fill(container, [roseGrid(exits), el("div", { class: "ud-row" }, ud), el("div", { class: "named-row" }, named)]);
    }
    function setRoseTab(t) {
        roseTab = t === "map" ? "map" : "rose";
        try { localStorage.setItem("ishar.roseTab", roseTab); } catch (e) {}
        renderRoom();
    }
    function renderRoom() {
        var r = S.room;
        var titles = el("div", { class: "rose-titles" }, [
            el("span", { class: "rose-name", text: stripColor((r && r.name) || "Somewhere") }),
            r && r.area ? el("span", { class: "rose-area dim", text: stripColor(r.area) + (r.environment ? " · " + stripColor(r.environment) : "") }) : null
        ]);
        // The pinned Room panel is a two-tab micro-group (Rose | Map) once the
        // map module is live; rose-only otherwise. Phones move with the deck's
        // d-pad (renderPad) and open the big map from More.
        var mapOn = !!(mapMod && mapMod.enabled());
        var tab = mapOn ? roseTab : "rose";
        var tabs = null;
        if (mapOn) {
            tabs = el("div", { class: "rose-tabs" }, [
                el("button", {
                    type: "button", class: tab === "rose" ? "active" : "",
                    "aria-pressed": tab === "rose" ? "true" : "false",
                    text: "Rose", onclick: function () { setRoseTab("rose"); }
                }),
                el("button", {
                    type: "button", class: tab === "map" ? "active" : "",
                    "aria-pressed": tab === "map" ? "true" : "false",
                    text: "Map", onclick: function () { setRoseTab("map"); }
                }),
                tab === "map" ? el("button", {
                    type: "button", class: "rose-expand", text: "⤢",
                    title: "Open map (Ctrl+M)", "aria-label": "Open map window",
                    onclick: function () { toggleOverlay("map"); }
                }) : null
            ]);
        }
        var head = el("div", { class: "rose-head" }, [titles, tabs]);
        var body = el("div", { class: "rose-body" });
        if (tab === "map") mapMod.renderMini(body);
        else renderRose(body);
        // The current room's note (map feature) rides the Room panel in both
        // tabs — one quiet clamped line; tap to edit.
        var note = mapOn && mapMod.currentNote ? mapMod.currentNote() : "";
        var noteRow = note ? el("button", {
            type: "button", class: "rose-note", text: note,
            title: "Edit room note",
            onclick: function () { mapMod.editCurrentNote(); }
        }) : null;
        fill(dom.room, [head, body, noteRow]);
        renderPad();
    }
    // The phone deck's d-pad. Same stability rule as the rose: all twelve
    // cells are always drawn at fixed spots, lit only where an exit exists.
    // The last cell carries named exits ("gate", "portal") — one sends
    // straight away, several open a menu.
    var PAD_CELLS = ["nw", "n", "ne", "u", "w", "look", "e", "d", "sw", "s", "se", "named"];
    function renderPad() {
        if (!dom.padGrid) return;
        var exits = (S.room && S.room.exits) || {};
        var named = Object.keys(exits).filter(function (k) { return !STD_DIRS[k]; });
        fill(dom.padGrid, PAD_CELLS.map(function (c) {
            var cls = "pad-k pad-" + c;
            if (c === "look") {
                return el("button", { type: "button", class: cls, "data-cmd": "look", "aria-label": "Look" }, biSvg("eye"));
            }
            if (c === "named") {
                if (!named.length) return el("span", { class: cls + " none", "aria-hidden": "true" }, biSvg("door-open"));
                var one = named.length === 1;
                return el("button", {
                    type: "button", class: cls + " menu-opener",
                    "data-cmd": one ? exitCmd(named[0]) : null, "data-act": one ? null : "pad-named",
                    "aria-label": one ? "Go " + named[0] : "Other exits"
                }, [biSvg("door-open"), el("span", { class: "pad-sub", text: one ? named[0] : named.length + " more" })]);
            }
            var kids = c === "u" ? [biSvg("arrow-up"), el("span", { class: "pad-sub", text: "Up" })]
                     : c === "d" ? [biSvg("arrow-down"), el("span", { class: "pad-sub", text: "Down" })]
                     : dirLabel(c);
            if (exits[c] == null) return el("span", { class: cls + " none", "aria-hidden": "true" }, kids);
            return el("button", { type: "button", class: cls, "data-cmd": c, "aria-label": "Go " + (c === "u" ? "up" : c === "d" ? "down" : c) }, kids);
        }));
    }
    function openNamedExits(anchor) {
        var exits = (S.room && S.room.exits) || {};
        openMenu("Other exits", Object.keys(exits).filter(function (k) { return !STD_DIRS[k]; }).map(function (k) {
            return { label: k, cmd: exitCmd(k) };
        }), anchor);
    }

    // ------------------------------------------------------------------
    // Occupants (Room.Occupants) — the room's targetable persons.
    // ------------------------------------------------------------------
    function applyOccupants(data) {
        S.occupants = (data && data.occupants) || [];
        // Keep default targets valid: drop any that left the room; refresh
        // their display name if still present.
        ["tgtHostile", "tgtFriendly"].forEach(function (slot) {
            var t = S[slot];
            if (!t) return;
            var found = null;
            for (var i = 0; i < S.occupants.length; i++) {
                if (S.occupants[i].handle === t.handle && !S.occupants[i].is_dead) { found = S.occupants[i]; break; }
            }
            if (found) t.desc = stripColor(found.short_desc || t.desc);
            else S[slot] = null;
        });
        renderOccupants();
        renderGroup();       // member menus map onto occupant handles
        renderVitals();      // target chip + tank line live near the foe bar
        tickHotbar();        // target-aware labels
        updateAttack();      // armed state + cycle count track the room
    }

    function setTarget(slot, occ) {
        // Toggle off if re-selecting the same handle.
        var cur = S[slot];
        if (cur && cur.handle === occ.handle) S[slot] = null;
        else S[slot] = { handle: occ.handle, desc: stripColor(occ.short_desc || occ.keyword) };
        renderOccupants();
        renderVitals();
        tickHotbar();
        updateAttack();
    }

    // What Alt+T / Tab may aim the ⚔ target at: live NPCs, in feed (= parser)
    // order. Never players (PK is not one accidental keystroke) nor your own
    // followers. Vendors and friendly-hinted NPCs are reachable but walked
    // last: skipping them outright read as a broken button, while putting
    // them behind every ordinary candidate keeps a hasty cycle off them.
    function isGuarded(o) { return !!o.is_shopkeeper || o.hostile_hint === "friendly"; }
    function ordinaryTargets() {
        return (S.occupants || []).filter(function (o) {
            return !(o.is_dead || o.is_player || o.is_loyal_follower || o.is_my_follower || isGuarded(o));
        });
    }
    function guardedTargets() {
        return (S.occupants || []).filter(function (o) {
            return isGuarded(o) && !(o.is_dead || o.is_player || o.is_loyal_follower || o.is_my_follower);
        });
    }
    function isHot(o) { return o.hostile_hint === "hostile" || !!o.fighting_you; }
    // What a menu offers as targets: the ordinary ones only, hostiles and
    // anyone beating on you first.
    function attackables() {
        var list = ordinaryTargets();
        return list.filter(isHot).concat(list.filter(function (o) { return !isHot(o); }));
    }
    // Only the first pick prefers a hostile. From there the walk is plain
    // feed order with the position remembered: re-ranking mid-fight (a mob
    // turning on you) or two mobs sharing a handle used to skip candidates.
    // `seen` counts the ordinary candidates visited this lap; the guarded
    // ones open up only once it has covered them all. A lap ends on "no
    // target", so the control clears itself without a separate ✕ (the phone
    // deck has no room for one).
    function cycleTarget(dir) {
        var ord = ordinaryTargets(), grd = guardedTargets();
        if (!ord.length && !grd.length) return false;
        dir = dir < 0 ? -1 : 1;
        var cur = S.tgtHostile;
        function at(list) {
            if (!cur) return -1;
            if (cur.list === list && list[cur.at] && list[cur.at].handle === cur.handle) return cur.at;
            for (var j = 0; j < list.length; j++) if (list[j].handle === cur.handle) return j;
            return -1;
        }
        function edge(list) { return dir > 0 ? 0 : list.length - 1; }
        function firstPick() {
            if (!ord.length) return { list: grd, i: edge(grd), seen: 0 };
            for (var k = 0; k < ord.length; k++) {
                var x = dir > 0 ? k : ord.length - 1 - k;
                if (isHot(ord[x])) return { list: ord, i: x, seen: 1 };
            }
            return { list: ord, i: edge(ord), seen: 1 };
        }
        var i = at(ord), g = i < 0 ? at(grd) : -1, next;
        if (i >= 0) {
            var seen = cur.seen || 1;
            next = seen < ord.length ? { list: ord, i: (i + dir + ord.length) % ord.length, seen: seen + 1 }
                 : grd.length ? { list: grd, i: edge(grd), seen: 0 } : null;
        } else if (g >= 0) {
            var h = g + dir;
            next = (h >= 0 && h < grd.length) ? { list: grd, i: h, seen: 0 } : null;
        } else {
            next = firstPick();
        }
        if (!next) { clearTarget(); return true; }
        var o = next.list[next.i];
        S.tgtHostile = { handle: o.handle, desc: stripColor(o.short_desc || o.keyword),
                         at: next.i, list: next.list, seen: next.seen };
        renderOccupants();
        renderVitals();
        tickHotbar();
        updateAttack(true);
        return true;
    }
    // Who Alt+G / the ✚ chip may aim beneficial abilities at: group members in
    // the room, the tank first, then group order. One step past the last is
    // "no ✚ target" — a defensive ability then goes out bare, which the game
    // resolves to yourself.
    function friendTargets() {
        var self = S.status ? firstWord(String(S.status.name || "")).toLowerCase() : "";
        var out = [];
        ((S.group && S.group.members) || []).forEach(function (m) {
            var name = stripColor(String(m.name || ""));
            if (m.in_room === false || firstWord(name).toLowerCase() === self) return;
            var o = groupMemberOcc(m);
            if (o) out[m.is_tank ? "unshift" : "push"]({ handle: o.handle, desc: firstWord(name), tank: !!m.is_tank });
        });
        return out;
    }
    function cycleFriend(dir) {
        var list = friendTargets();
        if (!list.length && !S.tgtFriendly) return false;
        dir = dir < 0 ? -1 : 1;
        var i = -1;
        if (S.tgtFriendly) for (var j = 0; j < list.length; j++) {
            if (list[j].handle === S.tgtFriendly.handle) { i = j; break; }
        }
        // Positions run -1 (none) .. length-1, wrapping through none.
        var span = list.length + 1;
        var n = ((i + 1 + dir) % span + span) % span - 1;
        if (!S.tgtFriendly && i < 0) n = dir > 0 ? 0 : list.length - 1;
        S.tgtFriendly = n < 0 ? null : { handle: list[n].handle, desc: list[n].desc };
        renderOccupants();
        renderVitals();
        renderGroup();
        tickHotbar();
        updateAttack(false, true);
        return true;
    }
    function clearTarget() {
        if (!S.tgtHostile) return;
        S.tgtHostile = null;
        renderOccupants();
        renderVitals();
        tickHotbar();
        updateAttack();
    }

    // The attack control resolves at press time: kill the ⚔ target, else bare
    // `assist` — the game then picks whoever is fighting you or your group,
    // so "no target" is the join-the-fight path, never an auto-picked victim.
    function attackCommand() {
        return S.tgtHostile ? "kill " + S.tgtHostile.handle : "assist";
    }
    function fireAttack() {
        if (!S.connected) return false;
        sendCmd(attackCommand());
        if (dom.attackBtn) flashSlot(dom.attackBtn);
        return true;
    }
    // Sic your loyal followers on the ⚔ target — the summoner reflex (pets open
    // the fight). Needs a target and a follower that can hear the order; a
    // no-op (returns false, so the hotkey combo isn't swallowed) otherwise.
    // Bare keyword, never the handle: each follower resolves ordinals from its
    // own spot in the room, so a viewer-relative "2.thug" could aim the wrong
    // way for them (mirrors the occupant menu's "Order attack", line ~4560).
    function orderFollowersAttack() {
        if (!S.connected || !S.tgtHostile || !anyLoyalFollowerHere()) return false;
        var o = occByHandle(S.tgtHostile.handle);
        if (!o) return false;
        sendCmd("order followers kill " + firstWord(o.keyword));
        if (dom.orderBtn) flashSlot(dom.orderBtn);
        return true;
    }

    function occHostileClass(o) {
        if (o.is_dead) return "dead";
        return o.hostile_hint === "hostile" ? "hostile"
             : o.hostile_hint === "friendly" ? "friendly" : "neutral";
    }

    // Relationship/position predicates over the Room.Occupants fields
    // (position, is_loyal_follower, is_my_follower, fighting_you,
    // is_your_target, fighting — GMCP 11.2.0). All degrade gracefully when
    // the fields are absent: predicates just return false and the new menu
    // options don't appear.
    function posLower(o) { return String((o && o.position) || "").toLowerCase(); }
    function occSleeping(o) { return posLower(o) === "sleeping"; }
    function occSeated(o) { var p = posLower(o); return p === "sitting" || p === "resting"; }
    function occByHandle(h) {
        if (!h) return null;
        for (var i = 0; i < (S.occupants || []).length; i++) {
            if (S.occupants[i].handle === h) return S.occupants[i];
        }
        return null;
    }
    function anyLoyalFollowerHere() {
        // Sleeping followers can't hear an order — offering "Order attack"
        // with only a sleeping pet present would send a command the game
        // rejects ("None of your loyal followers can hear you.").
        return (S.occupants || []).some(function (o) {
            return o.is_loyal_follower && !o.is_dead && !occSleeping(o);
        });
    }
    // Triage tint for a group member's hp readout — the game's condition-
    // color breakpoints (get_condition_color), coarsened to three tiers:
    // ≤40 danger, ≤60 warn, else ok.
    function hpTintClass(p) {
        if (p == null) return "";
        return p <= 40 ? " cond-low" : p <= 60 ? " cond-mid" : " cond-ok";
    }
    // Terse label for a fight edge ("⚔ guard"): the keyword reads better in a
    // cramped row than a full short_desc.
    function occFightLabel(o) {
        if (o.fighting_you) return "⚔ you";
        if (!o.fighting) return "";
        var t = occByHandle(o.fighting);
        return "⚔ " + (t ? firstWord(t.keyword) : "…");
    }

    function renderOccupants() {
        // Slain occupants stay in the FEED (they hold parser ordinal slots,
        // #1679) but not in the PANEL: the corpse object in Room.Contents is
        // the single representation of a body — two rows for one corpse was
        // the panel's most confusing moment (post-kill).
        var occ = (S.occupants || []).filter(function (o) { return !o.is_dead; });
        var items = S.roomItems || [];
        var nodes = S.roomNodes || [];
        var hasShop = occ.some(function (o) { return o.is_shopkeeper; });
        // Room-level List (every shop here) only when there's a shop to list.
        var actions = hasShop
            ? [el("button", { type: "button", class: "panel-h-btn", "data-cmd": "list", title: "List every shopkeeper's wares here", text: "List" })]
            : null;
        var head = panelHeader("occupants", "Room (" + (occ.length + items.length + nodes.length) + ")", false, actions);
        var kids = [head];
        if (!isCollapsed("occupants")) {
            if (!occ.length && !items.length && !nodes.length) {
                kids.push(el("div", { class: "panel-empty", text: "Nothing else here." }));
            } else if (occ.length) {
                // Target chips (current defaults) so they're visible at a glance.
                if (S.tgtHostile || S.tgtFriendly) {
                    var chips = [];
                    if (S.tgtHostile) chips.push(el("span", { class: "tgt-chip hostile", title: "Offensive abilities target this", text: "⚔ " + S.tgtHostile.desc }));
                    if (S.tgtFriendly) chips.push(el("span", { class: "tgt-chip friendly", title: "Beneficial abilities target this", text: "✚ " + S.tgtFriendly.desc }));
                    kids.push(el("div", { class: "tgt-chips" }, chips));
                }
                var list = el("ul", { class: "occ-list" });
                // Iterate the UNFILTERED list: data-idx must index S.occupants
                // (openHostMenu reads it back); dead entries just skip.
                (S.occupants || []).forEach(function (o, i) {
                    if (o.is_dead) return;
                    var marks = "";
                    if (S.tgtHostile && S.tgtHostile.handle === o.handle) marks += " ⚔";
                    if (S.tgtFriendly && S.tgtFriendly.handle === o.handle) marks += " ✚";
                    // Position tag for anyone not simply standing (the same
                    // cue the room text gives: "is sleeping here").
                    var ptag = (o.position && posLower(o) !== "standing")
                        ? posLower(o) : "";
                    var fight = occFightLabel(o);
                    var isTgt = S.tgtHostile && S.tgtHostile.handle === o.handle;
                    var row = el("li", {
                        class: "occ-row " + occHostileClass(o) + (isTgt ? " is-tgt" : ""),
                        "data-menu": "occupant", "data-idx": i,
                        title: "Tap for actions"
                    }, [
                        el("span", { class: "occ-icon", "aria-hidden": "true", text: o.is_player ? "☻" : "•" }),
                        el("span", { class: "occ-name", text: stripColor(o.short_desc || o.keyword) }),
                        o.is_loyal_follower ? el("span", { class: "occ-loyal", title: "Loyal follower — takes your orders", text: "⚑" }) : null,
                        o.is_shopkeeper ? el("span", { class: "occ-shop", title: "Sells wares — List", text: "$" }) : null,
                        ptag ? el("span", { class: "occ-pos", text: ptag }) : null,
                        fight ? el("span", { class: "occ-fight" + (o.fighting_you ? " you" : ""), title: o.fighting_you ? "Fighting YOU" : "In combat", text: fight }) : null,
                        marks ? el("span", { class: "occ-marks", "aria-hidden": "true", text: marks }) : null,
                        el("button", { type: "button", class: "row-more", "data-menu": "occupant", "data-idx": i, "aria-label": "Actions", text: "⋯" })
                    ]);
                    list.appendChild(row);
                });
                kids.push(list);
            }
            // Ground objects and harvest nodes (Room.Contents) share the panel:
            // the room's whole interaction surface lives in one place.
            if (items.length) {
                kids.push(el("div", { class: "sub-h", text: "On the ground" }));
                kids.push(groundList(items));
            }
            if (nodes.length) {
                kids.push(el("div", { class: "sub-h", text: "Nodes" }));
                kids.push(nodeList(nodes));
            }
        }
        fill(dom.occupants, kids);
    }

    // ------------------------------------------------------------------
    // Ground items + nodes (Room.Contents) — rendered inside the Room panel.
    // ------------------------------------------------------------------
    // Client-side eligibility join for a harvest source (a node, or a corpse's
    // `harvest` object): mirrors the game's gate — must hold the profession,
    // and harvest_rank_allows (rank + 5 >= required, i.e. tier != "blocked").
    // A profession-less source is open to everyone.
    function harvestStanding(hv) {
        var req = Math.max(1, Number(hv.required_rank) || 1);
        if (!hv.profession_id) return { ok: true, tier: null, req: req };
        var prof = professionById(hv.profession_id);
        if (!prof) return { ok: false, tier: "blocked", untrained: true, req: req };
        var rank = Number(prof.rank) || 0;
        var tier = profTier(req - rank);
        // rank 0 = held but never practiced: harvest_rank_allows hard-fails
        // rank <= 0 server-side regardless of the delta.
        return { ok: rank > 0 && tier !== "blocked", tier: tier, prof: prof, req: req };
    }
    function harvestChip(hv) {
        var hs = harvestStanding(hv);
        var profName = hs.prof ? hs.prof.name : (hv.profession || "");
        var title = hs.untrained ? "Harvestable — requires " + (profName || "a profession you lack")
            : hs.ok ? "Harvestable — requires rank " + hs.req + (profName ? " " + profName : "")
            : "Harvestable — " + (profName ? profName + " " : "") + "rank " + hs.req + " needed (yours: " + (hs.prof ? hs.prof.rank : 0) + ")";
        return el("span", {
            class: "tag harvest tier-" + (hs.tier || "open"),
            title: title, text: "⛏ r" + hs.req
        });
    }
    // Server-computed handle first (exact instance), keyword join as fallback.
    function groundTarget(it) { return it.handle || targetOf(it.keywords || it.name); }
    // Nodes are matched by exact keyword token (or name substring) game-side —
    // NOT the object parser — so send one bare token, never a dotted join.
    function nodeTarget(n) {
        var k = firstWord(n.keywords);
        if (k) return k;
        var w = String(stripColor(n.name || "")).trim().split(/\s+/);
        return (w[w.length - 1] || "").replace(/[^A-Za-z0-9]/g, "");
    }

    function groundList(items) {
        var list = el("ul", { class: "row-list ground" });
        items.forEach(function (it, i) {
            var isContainer = it.type === "container";
            var hasContents = !!(it.contents && it.contents.length);
            var open = isContainer && !it.closed;
            // Expand-state key WITHOUT the handle's ordinal: "2.corpse.rat"
            // becomes "1.corpse.rat" when an earlier duplicate goes away, and
            // an ordinal-bearing key would silently drop the expansion (and
            // accrete stale variants in localStorage). Same-keyword duplicates
            // sharing one expand state is the lesser wart.
            var ekey = "g" + targetOf(it.keywords || it.name);
            var canExpand = open && hasContents;
            var isOpen = canExpand && !!expanded[ekey];
            var kids = [];
            if (canExpand) {
                kids.push(el("button", {
                    type: "button", class: "row-caret", "data-expand": ekey,
                    "aria-expanded": isOpen ? "true" : "false",
                    "aria-label": (isOpen ? "Collapse contents of " : "Expand contents of ") + stripColor(it.name || "container"),
                    text: isOpen ? "▾" : "▸"
                }));
            }
            if (it.is_corpse) kids.push(el("span", { class: "gnd-icon corpse", title: "Corpse", "aria-hidden": "true", text: "☠" }));
            kids.push(el("span", { class: "row-name", text: stripColor(it.name) }));
            if (it.count && it.count > 1) kids.push(el("span", { class: "tag", text: "×" + it.count }));
            // Glanceable loot count while the contents are folded.
            if (canExpand && !isOpen) kids.push(el("span", { class: "tag dim", text: it.contents.length + " inside" }));
            if (it.harvest) kids.push(harvestChip(it.harvest));
            // Closed/empty container state glyph (same language as inventory).
            if (isContainer && !it.is_corpse && (it.closed || !hasContents)) {
                kids.push(el("span", {
                    class: "row-glyph", "aria-hidden": "true",
                    title: it.locked ? "Locked" : it.closed ? "Closed — Open to see inside" : "Empty container",
                    text: it.closed || it.locked ? "🔒" : "📦"
                }));
            }
            kids.push(el("button", { type: "button", class: "row-more", "data-menu": "grounditem", "data-idx": i, "aria-label": "Actions", text: "⋯" }));
            list.appendChild(el("li", {
                class: "item-row ground" + (it.is_corpse ? " corpse" : ""),
                "data-menu": "grounditem", "data-idx": i, title: "Tap for actions"
            }, kids));
            if (isOpen) {
                var sub = el("ul", { class: "row-list sub" });
                var ct = groundTarget(it);
                groupStackables(it.contents).forEach(function (c) {
                    var tgt = targetOf(c.keywords || c.name);
                    // Row tap loots the item directly (the corpse-looting hot
                    // path); ⋯ opens the menu.
                    sub.appendChild(el("li", {
                        class: "item-row sub", "data-cmd": "get " + tgt + " from " + ct,
                        title: "Take from " + stripColor(it.name || "container") + " — ⋯ for more"
                    }, [
                        el("span", { class: "row-name", text: stripColor(c.name) }),
                        (c.count && c.count > 1) ? el("span", { class: "tag", text: "×" + c.count }) : null,
                        el("button", {
                            type: "button", class: "row-more", "data-menu": "groundcontent",
                            "data-target": tgt, "data-name": stripColor(c.name || ""), "data-container": ct,
                            "aria-label": "Actions", text: "⋯"
                        })
                    ]));
                });
                list.appendChild(sub);
            }
        });
        return list;
    }

    function nodeList(nodes) {
        var list = el("ul", { class: "row-list ground" });
        nodes.forEach(function (n, i) {
            var hs = harvestStanding(n);
            list.appendChild(el("li", {
                class: "item-row ground node", "data-menu": "node", "data-idx": i, title: "Tap for actions"
            }, [
                el("span", { class: "gnd-icon node" + (hs.tier ? " tier-" + hs.tier : ""), "aria-hidden": "true", text: "✦" }),
                el("span", { class: "row-name", text: stripColor(n.name) }),
                harvestChip(n),
                el("button", { type: "button", class: "row-more", "data-menu": "node", "data-idx": i, "aria-label": "Actions", text: "⋯" })
            ]));
        });
        return list;
    }

    // ------------------------------------------------------------------
    // Equipment
    // ------------------------------------------------------------------
    // Condition as one colour-coded dot — the numeric % and its word
    // ("pristine"/"worn"/…) ride in the title rather than eating a whole row.
    function conditionDot(c) {
        if (c == null) return null;
        // Real feed: int 0-100. Older/demo: a word. Colour numeric by value.
        var n = Number(c);
        if (!isNaN(n) && String(c).match(/^\s*\d/)) {
            var cls = n >= 90 ? "cond-ok" : n >= 50 ? "cond-mid" : "cond-low";
            var lbl = n >= 95 ? "pristine" : n >= 75 ? "good" : n >= 40 ? "worn" : n > 0 ? "battered" : "ruined";
            return el("span", { class: "cond-dot " + cls, title: "Condition " + n + "% — " + lbl, "aria-hidden": "true", text: "●" });
        }
        return el("span", { class: "cond-dot", title: "Condition " + String(c), "aria-hidden": "true", text: "●" });
    }
    // A stable key for a container's expand state (vnum when the game sends
    // one, else its target keyword).
    function containerKey(it) {
        return it.vnum != null ? "v" + it.vnum : "k" + targetOf(it.keywords || it.name);
    }
    // Fold identical stackable items into one row with a ×count. The game
    // often emits duplicate rows instead of a count (two "a glyph of
    // teleportation"), so we default to stacking: same name + type +
    // condition merges. Containers are always distinct (each may hold
    // different things) and are never merged.
    function groupStackables(items) {
        var out = [], seen = {};
        (items || []).forEach(function (it) {
            if (it.type === "container" || (it.contents && it.contents.length)) { out.push(it); return; }
            var key = stripColor(it.name || "") + "\x1f" + (it.type || "") + "\x1f" + (it.condition == null ? "" : it.condition);
            var qty = Number(it.count) || 1;
            if (seen[key] != null) { out[seen[key]].count += qty; return; }
            var copy = {};
            for (var k in it) if (Object.prototype.hasOwnProperty.call(it, k)) copy[k] = it[k];
            copy.count = qty;
            seen[key] = out.length;
            out.push(copy);
        });
        return out;
    }
    function itemDataset(it, kind, container) {
        return {
            "data-menu": "item", "data-kind": kind || "item",
            "data-target": targetOf(it.keywords || it.name),
            "data-otype": it.type || "",
            "data-name": stripColor(it.name || ""),
            "data-vnum": (it.vnum != null ? String(it.vnum) : ""),
            "data-container": container || "",
            "data-closeable": it.closeable ? "1" : "",
            "data-closed": it.closed ? "1" : "",
            "data-disen": (Number(it.disenchant_rank) > 0) ? String(it.disenchant_rank) : ""
        };
    }
    // A consumable row (potion/scroll/…) can pin to the action bar for one-tap
    // use. The keyword command derived here is what a pin stores and fires.
    function isPinnable(it) { return !!(it && PIN_TYPES[it.type] && TYPE_VERB[it.type]); }
    // One inventory/equipment row. Everything stays on a single line: an
    // optional lead cell (an expand caret for an open container, else a
    // condition dot), the name, a ×count, a container state glyph, and the
    // ⋯ actions button.
    function itemRow(it, kind, container) {
        var ds = itemDataset(it, kind, container);
        var isContainer = it.type === "container";
        var hasContents = !!(it.contents && it.contents.length);
        var kids = [];
        if (kind === "equip") kids.push(el("span", { class: "slot", text: it.location || it.slot || "" }));
        // Lead cell (fixed-width so names align): caret for an expandable
        // container, otherwise the condition dot.
        if (isContainer && hasContents) {
            var ck = containerKey(it), isOpen = !!expanded[ck];
            kids.push(el("button", {
                type: "button", class: "row-caret", "data-expand": ck,
                "aria-expanded": isOpen ? "true" : "false",
                "aria-label": (isOpen ? "Collapse contents of " : "Expand contents of ") + stripColor(it.name || "container"),
                text: isOpen ? "▾" : "▸"
            }));
        } else if (!isContainer) {
            var dot = conditionDot(it.condition);
            if (dot) kids.push(dot);
        }
        kids.push(el("span", { class: "row-name", text: stripColor(it.name) }));
        if (it.count && it.count > 1) kids.push(el("span", { class: "tag", text: "×" + it.count }));
        // A closed/locked (or empty) container can't be searched inline — mark
        // its state with a glyph instead of a caret.
        if (isContainer && (it.closed || !hasContents)) {
            kids.push(el("span", {
                class: "row-glyph", "aria-hidden": "true",
                title: it.locked ? "Locked" : it.closed ? "Closed" : "Container",
                text: it.closed || it.locked ? "🔒" : "📦"
            }));
        }
        // Fast pin: a consumable row carries a ☆/★ toggle straight to the action
        // bar (worn gear is the Gear overlay's business, so it's skipped there).
        if (kind !== "equip" && isPinnable(it)) {
            var pinned = itemSlotIndex(it.vnum != null ? it.vnum : null,
                TYPE_VERB[it.type] + " " + targetOf(it.keywords || it.name)) !== -1;
            kids.push(el("button", {
                type: "button", class: "item-pin" + (pinned ? " on" : ""), "data-pin": "1",
                "aria-label": pinned ? "Unpin from action bar" : "Pin to action bar",
                title: pinned ? "Pinned to the action bar" : "Pin to the action bar",
                text: pinned ? "★" : "☆"
            }));
        }
        kids.push(el("button", { type: "button", class: "row-more", "aria-label": "Actions", text: "⋯" }));
        ds.class = "item-row" + (kind === "content" ? " sub" : "");
        return el("li", assign(ds, {}), kids);
    }
    function assign(a, b) { Object.keys(b).forEach(function (k) { a[k] = b[k]; }); return a; }

    // A row list where an open, expanded container row is followed by a
    // sub-list of its contents. Shared by the inventory and equipment panels
    // so a WORN container (a backpack on the back) is inspectable exactly like
    // a carried one — the game already emits worn-container contents in
    // Char.Equipment (#1590); the equipment panel just wasn't rendering them
    // (issue #1801). Contents render only when the container is expanded
    // (packs start collapsed); stackable rows are folded to a ×count.
    function itemListWithContents(items, kind) {
        var list = el("ul", { class: "row-list" });
        // Worn gear occupies distinct slots (Head, Left/Right finger, …) so it
        // is never stacked; carried piles are.
        var top = kind === "equip" ? (items || []) : groupStackables(items);
        top.forEach(function (it) {
            list.appendChild(itemRow(it, kind));
            if (it.type === "container" && it.contents && it.contents.length && expanded[containerKey(it)]) {
                var sub = el("ul", { class: "row-list sub" });
                var ct = targetOf(it.keywords || it.name);
                groupStackables(it.contents).forEach(function (c) { sub.appendChild(itemRow(c, "content", ct)); });
                list.appendChild(sub);
            }
        });
        return list;
    }

    // Worn gear fills the Character overlay's "Worn" column (#char-gear). Feed
    // order is the game's wear-slot order (head→feet), so the list reads like a
    // paperdoll without the client hardcoding a slot map the game owns.
    function renderEquipment() {
        var items = S.equipment || [];
        fill(dom.equipment, items.length
            ? itemListWithContents(items, "equip")
            : el("div", { class: "panel-empty", text: "Nothing worn." }));
    }

    // ------------------------------------------------------------------
    // Bags overlay — all storage in one place, worn and carried. Container
    // cards head the view (a worn pack tagged "worn: Back", a carried sack
    // "carried"), each spilling its contents unless closed/locked; then the
    // loose carried items, components pouch, and coins. Renders bare (the
    // window/sheet supplies the "Bags" title). See docs/design/decisions.md
    // (2026-07-19, HUD Bags overlay + item pinning).
    // ------------------------------------------------------------------
    function wornContainers() {
        return (S.equipment || []).filter(function (it) { return it && it.type === "container"; });
    }
    function bagsHaveContent() {
        var inv = S.inventory;
        if (inv) {
            if ((inv.items || []).length) return true;
            if ((inv.components || []).length) return true;
            if ((inv.coins || []).some(function (c) { return !/obsidian/i.test(c.name || ""); })) return true;
        }
        return wornContainers().length > 0;
    }
    // One container card: a header (its own action menu — open/close/get-all)
    // tagged by provenance, over its contents (or a "locked/closed" note). Worn
    // containers use the equip kind so the menu offers Remove, not Drop.
    function bagCard(it, prov, worn) {
        var kind = worn ? "equip" : "item";
        var ds = itemDataset(it, kind);
        var head = el("button", assign(ds, {
            type: "button", class: "bag-h", "data-menu": "item"
        }), [
            el("span", { class: "bag-ic", "aria-hidden": "true", text: it.locked || it.closed ? "🔒" : "📦" }),
            el("span", { class: "bag-nm", text: stripColor(it.name) }),
            el("span", { class: "bag-prov" + (worn ? " worn" : ""), text: prov }),
            it.locked ? el("span", { class: "bag-lock", text: "🔒 locked" }) : null
        ]);
        var body;
        if (it.closed || it.locked) {
            body = el("ul", { class: "bag-items" }, el("li", { class: "dim",
                text: it.locked ? "locked — unlock to view contents" : "closed — open to view contents" }));
        } else if (it.contents && it.contents.length) {
            var ct = targetOf(it.keywords || it.name);
            body = el("ul", { class: "row-list" },
                groupStackables(it.contents).map(function (c) { return itemRow(c, "content", ct); }));
        } else {
            body = el("ul", { class: "bag-items" }, el("li", { class: "dim", text: "empty" }));
        }
        return el("div", { class: "bag" }, [head, body]);
    }
    function renderInventory() {
        if (!dom.inventory) return;
        var inv = S.inventory, kids = [];

        wornContainers().forEach(function (it) {
            kids.push(bagCard(it, "worn: " + (it.location || it.slot || "worn"), true));
        });
        ((inv && inv.items) || []).forEach(function (it) {
            if (it.type === "container") kids.push(bagCard(it, "carried", false));
        });

        var loose = ((inv && inv.items) || []).filter(function (it) { return it.type !== "container"; });
        if (loose.length) {
            kids.push(el("div", { class: "sub-h", text: "Loose in inventory" }));
            kids.push(itemListWithContents(loose, "item"));
        }

        // Components — collapsible on its own and default-collapsed, since a
        // crafter's pouch gets very long. A tap withdraws from the pouch.
        var comps = (inv && inv.components) || [];
        if (comps.length) kids.push(componentsSection(comps));

        // Obsidian's worth is already folded into the purse "Gold" total shown in
        // the Character sheet, so a separate obsidian line here is redundant.
        var shownCoins = ((inv && inv.coins) || []).filter(function (c) { return !/obsidian/i.test(c.name || ""); });
        if (shownCoins.length) {
            kids.push(el("div", { class: "coins", text: shownCoins.map(function (c) { return c.count + " " + c.name; }).join(" · ") }));
        }

        fill(dom.inventory, kids.length ? kids : el("div", { class: "panel-empty", text: inv ? "Empty." : "—" }));
    }

    function componentsSection(comps) {
        var key = "components";
        if (collapsed[key] === undefined) collapsed[key] = true;   // default collapsed
        var isCol = !!collapsed[key];
        var head = el("button", {
            type: "button", class: "sub-h collapse" + (isCol ? " collapsed" : ""),
            "data-collapse": key, "aria-expanded": isCol ? "false" : "true"
        }, [
            el("span", { class: "panel-caret", "aria-hidden": "true", text: isCol ? "▸" : "▾" }),
            "Components (" + comps.length + ")"
        ]);
        var out = [head];
        if (!isCol) {
            var list = el("ul", { class: "row-list" });
            comps.forEach(function (c) {
                var name = stripColor(c.name);
                var li;
                if (c.keywords) {
                    // Real keyword: a tap withdraws from the pouch directly (the
                    // requested behaviour); ⋯ opens deposit/examine.
                    var tgt = targetOf(c.keywords);
                    li = el("li", { class: "item-row comp", "data-cmd": "get " + tgt + " pouch", title: "Withdraw from pouch — ⋯ for more" }, [
                        el("span", { class: "row-name", text: name }),
                        c.count > 1 ? el("span", { class: "tag", text: "×" + c.count }) : null,
                        el("button", { type: "button", class: "row-more", "data-menu": "component", "data-target": tgt, "data-name": name, "aria-label": "Actions", text: "⋯" })
                    ]);
                } else {
                    // No keywords (pre-deploy of the game field): a name-derived
                    // withdraw wouldn't resolve, so offer examine only.
                    li = el("li", { class: "item-row comp", "data-cmd": "examine " + targetOf(c.name), title: "Examine" }, [
                        el("span", { class: "row-name", text: name }),
                        c.count > 1 ? el("span", { class: "tag", text: "×" + c.count }) : null
                    ]);
                }
                list.appendChild(li);
            });
            out.push(list);
        }
        return el("div", { class: "comp-section" }, out);
    }

    // ------------------------------------------------------------------
    // Character sheet — Char.Train (stats/resources) plus the Char.Status
    // reference kv (align/currency/remort), folded together now that both are
    // one overlay app rather than a column panel and a tab. Renders bare (the
    // window/sheet supplies the title). XP graduated out to the ambient strip
    // (renderXp); affects graduated out of the old Status tab: self buffs/
    // debuffs are ambient (renderSelfAffects), maintained magic is Tracked
    // Spells (renderTracked). See docs/design/decisions.md (2026-07-18
    // re-tiering, 2026-07-19 overlay migration + XP strip).
    // ------------------------------------------------------------------
    function renderTrain() {
        var t = S.train, st = S.status, kids = [];
        if (t) {
            if (t.can_advance) kids.push(el("button", { class: "action-btn", "data-cmd": "advance", text: "⬆ Advance available" }));
            var ul = el("ul", { class: "kv" });
            (t.stats || []).forEach(function (s) {
                ul.appendChild(el("li", {}, [el("span", { text: s.name }), el("span", { text: s.value + (s.add ? " (+" + s.add + ")" : "") })]));
            });
            (t.resources || []).forEach(function (r) {
                ul.appendChild(el("li", {}, [el("span", { text: r.label || r.name }), el("span", { text: r.value + " / " + r.max })]));
            });
            (t.aux || []).forEach(function (a) {
                ul.appendChild(el("li", {}, [el("span", { text: a.label || a.name }), el("span", { text: a.value })]));
            });
            kids.push(ul);
        }
        if (st) {
            var sul = el("ul", { class: "kv" });
            [["Align", st.align], ["Gold", Number(st.gold || 0).toLocaleString()],
             ["To level", Number(st.tnl || 0).toLocaleString()], ["Bank", Number(st.bank || 0).toLocaleString()],
             ["Remort", st.remort]].forEach(function (kvp) {
                sul.appendChild(el("li", {}, [el("span", { text: kvp[0] }), el("span", { text: String(kvp[1]) })]));
            });
            kids.push(sul);
        }
        // Achievements live one hop away, not here: the row is the door the
        // "check my character" reflex expects (isharmud/ishar-web#157).
        if (S.achievements && (S.achievements.rows.length || S.achievements.points)) {
            var achEarned = S.achievements.rows.filter(function (a) { return a.done; }).length;
            kids.push(el("button", {
                class: "char-achv", type: "button",
                "aria-label": "Open achievements",
                onclick: function () { toggleOverlay("achievements"); }
            }, [
                el("span", { text: "Achievements" }),
                el("span", { class: "char-achv-n" }, [
                    el("b", { text: String(S.achievements.points) }),
                    " pts · " + achEarned + " of " + S.achievements.rows.length
                ])
            ]));
        }
        fill(dom.train, kids.length ? kids : [el("div", { class: "panel-empty", text: "—" })]);
    }

    // ------------------------------------------------------------------
    // XP — a hairline ambient strip below the terminal. The fill is
    // Char.Train.xp_pct; the caption beside it names the level it's climbing
    // toward (Char.Status.level + 1), with the % tinted violet (--hud-xp).
    // Progress-to-level is glanced at constantly, so it earns permanent space
    // rather than living in the Character overlay (docs/design/decisions.md
    // 2026-07-19 XP strip). Hidden until the feed arrives so the strip never
    // shows an empty bar.
    // ------------------------------------------------------------------
    function renderXp() {
        if (!dom.xpstrip) return;
        var t = S.train;
        if (!t || t.xp_pct == null) { dom.xpstrip.hidden = true; return; }
        var p = clamp(t.xp_pct, 0, 100);
        dom.xpFill.style.width = p + "%";
        var lvl = S.status && S.status.level != null ? Number(S.status.level) : null;
        fill(dom.xpLabel, [
            el("span", { text: "XP" }),
            el("span", { class: "xp-pct", text: p + "%" }),
            lvl != null ? el("span", { text: "· to L" + (lvl + 1) }) : null
        ]);
        dom.xpstrip.hidden = false;
    }

    function mini(p, cls) {
        return el("span", { class: "mini " + cls }, el("span", { style: "width:" + clamp(p, 0, 100) + "%" }));
    }

    // ------------------------------------------------------------------
    // Affects (Char.Affects) — split by how they're consumed. Self buffs and
    // debuffs are ambient icons by the vitals (glanced at constantly); the
    // magic you maintain is the persistent Tracked Spells panel (monitored
    // across a fight). Absolute expiry is stamped once on arrival, so a
    // countdown never snaps back to full on an unrelated re-render.
    // ------------------------------------------------------------------
    function affExpiry(x) { return (x && x._expiry != null) ? x._expiry : now() + (Number(x && x.duration) || 0); }
    function affSoon(rem) { return rem > 0 && rem <= AFFECT_SOON; }

    function selfAffTile(x, kind) {
        var exp = affExpiry(x), rem = exp - now(), soon = affSoon(rem), name = stripColor(x.name);
        var tile = el("span", {
            class: "self-aff " + kind + (soon ? " alarm" : ""),
            "data-expiry": exp, title: name + " — " + fmtDur(rem)
        }, iconSvg(iconName({ name: x.name }), "gi"));
        if (soon) tile.appendChild(el("span", { class: "self-aff-chip", text: fmtDur(rem) }));
        return tile;
    }
    function renderSelfAffects() {
        if (!dom.selfAffects) return;
        var a = S.affects, tiles = [];
        if (a) {
            (a.buffs || []).forEach(function (x) { tiles.push(selfAffTile(x, "buff")); });
            (a.debuffs || []).forEach(function (x) { tiles.push(selfAffTile(x, "debuff")); });
        }
        fill(dom.selfAffects, tiles);
        dom.selfAffects.hidden = tiles.length === 0;
    }

    // Color the maintained-spell target by relationship: self, a group-mate
    // (member or ally), or a foe (anyone else — an enemy debuff you sustain).
    function maintainTargetClass(target) {
        var tg = String(target || "").toLowerCase();
        if (!tg || tg === "self") return "self";
        var self = S.status && String(S.status.name || "").toLowerCase();
        if (self && tg === self) return "self";
        var g = S.group;
        if (g) {
            var roster = (g.members || []).concat(g.allies || []);
            for (var i = 0; i < roster.length; i++) {
                if (String(roster[i].name || "").toLowerCase() === tg) return "mate";
            }
        }
        return "foe";
    }
    function trackedRow(x) {
        var exp = affExpiry(x), rem = exp - now(), soon = affSoon(rem);
        var body = [el("span", { class: "aff-name", text: stripColor(x.name) })];
        if (x.target) {
            body.push(el("span", { class: "aff-tgt " + maintainTargetClass(x.target),
                text: "› " + (String(x.target).toLowerCase() === "self" ? "self" : stripColor(x.target)) }));
        }
        var kids = [
            el("span", { class: "aff-ic" }, iconSvg(iconName({ name: x.skill || x.name }), "gi")),
            el("div", { class: "aff-body" }, body),
            el("span", { class: "aff-time", "data-expiry": exp, text: fmtDur(rem) })
        ];
        if (x.releasable && x.skill) {
            kids.push(el("button", { type: "button", class: "aff-rel",
                "data-cmd": "release spell " + nameOf(x.skill) + " " + (x.handle || ""),
                title: "Release this spell", text: "release" }));
        }
        return el("li", { class: "aff maint" + (soon ? " soon" : ""), "data-expiry": exp }, kids);
    }
    function renderTracked() {
        if (!dom.tracked) return;
        var a = S.affects;
        var list = (a && a.maintained) ? a.maintained.slice() : [];
        // Soonest-to-drop first — the decision-critical row leads.
        list.sort(function (p, q) { return affExpiry(p) - affExpiry(q); });
        var head = panelHeader("tracked", "Tracked Spells" + (list.length ? " (" + list.length + ")" : ""), false);
        var kids = [head];
        if (!isCollapsed("tracked")) {
            kids.push(list.length
                ? el("ul", { class: "aff-list" }, list.map(trackedRow))
                : el("div", { class: "panel-empty", text: "None active." }));
        }
        fill(dom.tracked, kids);
        markTrackedAlarm(anyMaintainedSoon());
    }
    function anyMaintainedSoon() {
        var a = S.affects, t = now();
        if (!a || !a.maintained) return false;
        for (var i = 0; i < a.maintained.length; i++) {
            if (affSoon(affExpiry(a.maintained[i]) - t)) return true;
        }
        return false;
    }
    // The phone can't see the Tracked panel, so a spell about to drop raises a
    // dot on its dock button — the ambient alarm without the panel on-screen.
    var trackedAlarm = false;
    function markTrackedAlarm(on) {
        if (trackedAlarm === !!on) return;
        trackedAlarm = !!on;
        var t = dom.more && dom.more.querySelector('.more-tile[data-panel="tracked"]');
        if (t) t.classList.toggle("alarm", trackedAlarm);
        markMoreTab();
    }
    // Per-second refresh (from the init interval): timers count down, and the
    // soon/alarm state re-evaluates without a feed. In-place so the tile pulse
    // and row tint aren't restarted each tick.
    function tickAffects() {
        var t = now();
        if (dom.selfAffects) {
            Array.prototype.forEach.call(dom.selfAffects.querySelectorAll(".self-aff[data-expiry]"), function (tile) {
                var rem = parseFloat(tile.getAttribute("data-expiry")) - t, soon = affSoon(rem);
                tile.classList.toggle("alarm", soon);
                var chip = tile.querySelector(".self-aff-chip");
                if (soon) {
                    if (!chip) { chip = el("span", { class: "self-aff-chip" }); tile.appendChild(chip); }
                    chip.textContent = fmtDur(rem);
                } else if (chip) { chip.parentNode.removeChild(chip); }
            });
        }
        if (dom.tracked) {
            Array.prototype.forEach.call(dom.tracked.querySelectorAll(".aff[data-expiry]"), function (row) {
                var rem = parseFloat(row.getAttribute("data-expiry")) - t;
                row.classList.toggle("soon", affSoon(rem));
                var tm = row.querySelector(".aff-time");
                if (tm) tm.textContent = fmtDur(rem);
            });
        }
        markTrackedAlarm(anyMaintainedSoon());
    }

    // ------------------------------------------------------------------
    // Group data is trusted only when it's actually OURS. The game's
    // Group.Update can list a player we merely `follow` (not group) as a
    // "member", leaking their vitals and location (isharmud/ishar-mud#1851). A
    // real group always lists us among its members; a follow-leak never does —
    // so if our own character isn't in `members`, drop the roster rather than
    // surface a stranger. Sanitizing at ingest closes every consumer at once:
    // the panel, the map overlay, and spell-target coloring. Remove once the
    // server gates Group.Update on same_group.
    var groupPendingSelf = false;
    function sanitizeGroup(data) {
        var members = (data && data.members) || [];
        if (!members.length) return data;
        var self = S.status ? firstWord(String(S.status.name || "")).toLowerCase() : "";
        var mine = !!self && members.some(function (m) {
            return firstWord(stripColor(String(m.name || ""))).toLowerCase() === self;
        });
        if (mine) return data;
        return { leader: "", size: 0, members: [], allies: [] };
    }
    function applyGroup() {
        var raw = S.groupRaw;
        var haveSelf = !!(S.status && String(S.status.name || ""));
        // No self-name yet (reconnect burst before Char.Status): suppress now,
        // revisit when it lands rather than risk showing an unverified roster.
        groupPendingSelf = !haveSelf && !!(raw && raw.members && raw.members.length);
        S.group = sanitizeGroup(raw);
        renderGroup();
        if (mapMod && mapMod.onGroup) mapMod.onGroup(S.group);
    }

    // Group (Group.Update) — the party pane. Members and allies with live
    // vitals, tank/threat state and fight edges; rows map onto Room.Occupants
    // entries (players by name, allies by loyal-follower short_desc) so one
    // tap opens the same action menu the occupants panel uses — heals, wake,
    // yank, orders — without duplicating a menu system.
    // ------------------------------------------------------------------
    function groupMemberOcc(m) {
        // A player member's occupant entry: players' keyword IS their name.
        for (var i = 0; i < (S.occupants || []).length; i++) {
            var o = S.occupants[i];
            if (o.is_player && !o.is_dead
                && firstWord(o.keyword).toLowerCase() === String(m.name || "").toLowerCase()) return o;
        }
        return null;
    }
    function groupAllyOcc(a) {
        // An ally row maps to a loyal-follower occupant with the same display
        // name; prefer own loyal followers so the menu's orders land on OUR
        // wolf when two identical wolves share the room.
        var name = stripColor(String(a.name || ""));
        var loose = null;
        for (var i = 0; i < (S.occupants || []).length; i++) {
            var o = S.occupants[i];
            if (o.is_player || o.is_dead) continue;
            if (stripColor(o.short_desc || "") !== name) continue;
            if (o.is_loyal_follower) return o;
            if (!loose) loose = o;
        }
        return loose;
    }
    function threatChip(x) {
        if (x.threat == null) return null;
        var lvl = x.threat_level || "";
        var txt = "T:" + x.threat + (x.tank_threat != null ? "/" + x.tank_threat : "");
        var title = x.tank_threat != null
            ? "Threat vs the tank's (" + x.tank_threat + ") on their target"
            : "Threat on their target";
        return el("span", { class: "grp-threat" + (lvl ? " threat-" + lvl : ""), title: title, text: txt });
    }
    // The single most decision-relevant status for a compact row: an
    // incapacitating state a healer must react to outranks the persistent tank
    // identity (which the row's left border + the sort already convey). Derived
    // from the game's `position` (asleep/stunned/fleeing), is_tank last.
    function grpStatusMark(x) {
        var p = String(x.position || "").toLowerCase();
        if (p.indexOf("stun") !== -1) return { cls: "mark-cc", label: "stunned" };
        if (p.indexOf("flee") !== -1) return { cls: "mark-cc", label: "fleeing" };
        if (p === "sleeping") return { cls: "mark-cc", label: "asleep" };
        if (x.is_tank) return { cls: "mark-tank", label: "tank" };
        return null;
    }
    // Compact sort: the people about to die lead; the tank floats up too (a 20pt
    // HP handicap), so the top of a scrolled raid list is exactly who a healer
    // acts on next. Unknown HP sinks to the bottom.
    function grpSortKey(x) {
        var hp = (x && x.hp_pct != null) ? x.hp_pct : 999;
        return hp - (x && x.is_tank ? 20 : 0);
    }
    function groupRowCompact(x, kind, idx, extraName, hasMenu) {
        var tint = hpTintClass(x.hp_pct);
        var mark = grpStatusMark(x);
        // Range: only the out-of-room case earns ink (in-room is the quiet
        // default a scan skips). The exact where is the full row's job.
        var away = x.in_room === false;
        var kids = [
            el("span", { class: "grp-cn", text: stripColor(String(x.name || "")) + (x.leader ? " ★" : "") }),
            el("span", { class: "grp-cbar" }, el("span", { class: tint, style: "width:" + clamp(x.hp_pct, 0, 100) + "%" })),
            el("span", { class: "grp-cp" + tint, text: (x.hp_pct != null ? x.hp_pct + "%" : "—") }),
            mark ? el("span", { class: "grp-ct " + mark.cls, text: mark.label }) : null,
            away ? el("span", { class: "grp-range", text: "away" }) : null
        ];
        // A row with nothing to offer (your own row; an out-of-room ally) is
        // information, not a control.
        if (!hasMenu) return el("li", { class: "grp grp-cmp grp-self" + (x.is_tank ? " tanking" : "") }, kids);
        // The whole row is the tap target — the delegated handler opens the menu
        // off any [data-menu] — so compact drops the explicit ⋯ to stay dense.
        return el("li", {
            class: "grp grp-cmp" + (x.is_tank ? " tanking" : ""),
            "data-menu": "grp", "data-gkind": kind, "data-gidx": idx,
            title: "Tap for actions"
        }, kids);
    }
    function groupRow(x, kind, idx, extraName, hasMenu) {
        var chips = [];
        if (x.is_tank) chips.push(el("span", { class: "grp-tank", title: "Tanking — enemies are targeting them", text: "TANK" }));
        var tc = threatChip(x);
        if (tc) chips.push(tc);
        if (x.fighting_name) chips.push(el("span", { class: "grp-fight", title: "Fighting", text: "⚔ " + stripColor(x.fighting_name) }));
        var p = String(x.position || "").toLowerCase();
        if (p && p !== "standing") chips.push(el("span", { class: "grp-pos", text: p }));
        // Where a mate is when they're not with you. The map owns the reveal
        // rule (exact room only for a zone you've discovered, else the area),
        // so the HUD never shows more than you've earned; fall back to a plain
        // "away" if the mapper isn't loaded.
        if (x.in_room === false) {
            var whereText = (mapMod && mapMod.memberWhere) ? mapMod.memberWhere(x) : "";
            if (!whereText) whereText = "away";
            chips.push(el("span", { class: "grp-away", title: "Not in your room", text: whereText }));
        }
        var main = el("div", { class: "grp-main" }, [
            el("div", { class: "grp-line" }, [
                el("span", { class: "grp-name", text: stripColor(String(x.name || "")) + (x.leader ? " ★" : "") }),
                extraName ? el("span", { class: "dim", text: " " + extraName }) : null,
                el("span", { class: "grp-hp-num" + hpTintClass(x.hp_pct), text: (x.hp_pct != null ? x.hp_pct + "%" : "") })
            ]),
            chips.length ? el("div", { class: "grp-chips" }, chips) : null,
            el("span", { class: "grp-bars" }, [mini(x.hp_pct, "hp"), mini(x.mp_pct, "mp"), mini(x.mv_pct, "mv")])
        ]);
        // A row with nothing to offer (your own row; an out-of-room ally) is
        // information, not a control — no menu affordances, no dead taps.
        if (!hasMenu) return el("li", { class: "grp grp-self" + (x.is_tank ? " tanking" : "") }, [main]);
        return el("li", {
            class: "grp" + (x.is_tank ? " tanking" : ""),
            "data-menu": "grp", "data-gkind": kind, "data-gidx": idx,
            title: "Tap for actions"
        }, [
            main,
            el("button", { type: "button", class: "row-more", "data-menu": "grp", "data-gkind": kind, "data-gidx": idx, "aria-label": "Actions", text: "⋯" })
        ]);
    }
    function groupDensityBtn() {
        var compact = groupDensity === "compact";
        return el("button", {
            type: "button", class: "panel-h-btn grp-dens" + (compact ? " on" : ""),
            "aria-pressed": compact ? "true" : "false",
            "aria-label": "Group density: " + (compact ? "compact" : "full") + " (tap to switch)",
            title: "Group density — full ↔ compact",
            text: compact ? "Compact" : "Full",
            onclick: function () { setGroupDensity(compact ? "full" : "compact"); }
        });
    }
    function setGroupDensity(d) {
        if (GROUP_DENSITIES.indexOf(d) === -1 || d === groupDensity) return;
        groupDensity = d;
        try { localStorage.setItem("ishar.groupDensity", d); } catch (e) {}
        renderGroup();
    }
    function renderGroup() {
        if (!dom.group) return;
        var g = S.group;
        var members = (g && g.members) || [];
        var allies = (g && g.allies) || [];
        var compact = groupDensity === "compact";
        var grouped = members.length || allies.length;
        var rowFn = compact ? groupRowCompact : groupRow;
        var listClass = "grp-list" + (compact ? " grp-cmp-list" : "");
        // The density toggle only earns header space when there's a group to
        // re-densify and the panel is open.
        var actions = (grouped && !isCollapsed("group")) ? [groupDensityBtn()] : null;
        var head = panelHeader("group", "Group" + (members.length ? " (" + (g.size != null ? g.size : members.length) + ")" : ""), false, actions);
        var kids = [head];
        if (!isCollapsed("group")) {
            if (!grouped) {
                kids.push(el("div", { class: "panel-empty", text: "Not grouped." }));
            } else {
                var selfName = S.status ? String(S.status.name || "").toLowerCase() : "";
                // Carry each row's ORIGINAL feed index so its tap menu still
                // resolves after a compact-mode reorder (data-gidx indexes the
                // unsorted S.group arrays).
                var appendList = function (arr, kind, extra) {
                    var rows = arr.map(function (v, i) { return { x: v, i: i }; });
                    if (compact) rows.sort(function (a, b) { return grpSortKey(a.x) - grpSortKey(b.x); });
                    var ul = el("ul", { class: listClass });
                    rows.forEach(function (r) { ul.appendChild(rowFn(r.x, kind, r.i, extra(r.x), hasRowMenu(r.x, kind, selfName))); });
                    return ul;
                };
                kids.push(appendList(members, "member", function () { return ""; }));
                if (allies.length) {
                    kids.push(el("div", { class: "sub-h", text: "Allies" }));
                    kids.push(appendList(allies, "ally", function (a) { return a.owner ? "(" + a.owner + ")" : ""; }));
                }
            }
        }
        fill(dom.group, kids);
        renderPadGroup(members);
    }
    // Landscape phones: the spare height above the d-pad carries party health,
    // lowest first — the one group fact watched every second. Rows open the
    // same menu as the Group panel.
    function renderPadGroup(members) {
        if (!dom.padGrp) return;
        var selfName = S.status ? String(S.status.name || "").toLowerCase() : "";
        var rows = members.map(function (v, i) { return { x: v, i: i }; })
            .sort(function (a, b) { return grpSortKey(a.x) - grpSortKey(b.x); }).slice(0, 5);
        fill(dom.padGrp, rows.map(function (r) {
            var menu = hasRowMenu(r.x, "member", selfName);
            return el(menu ? "button" : "div", {
                type: menu ? "button" : null,
                class: "pad-g" + (r.x.is_tank ? " tanking" : "") + (isFriendTarget(r.x) ? " aimed" : ""),
                "data-menu": menu ? "grp" : null, "data-gkind": menu ? "member" : null, "data-gidx": menu ? r.i : null
            }, [
                el("span", { class: "pad-gn", text: stripColor(String(r.x.name || "")) }),
                el("span", { class: "grp-cbar" }, el("span", { class: hpTintClass(r.x.hp_pct), style: "width:" + clamp(r.x.hp_pct, 0, 100) + "%" }))
            ]);
        }));
    }
    function isFriendTarget(m) {
        var o = S.tgtFriendly ? groupMemberOcc(m) : null;
        return !!o && o.handle === S.tgtFriendly.handle;
    }
    // Your own row never has actions; other members always have at least Tell.
    // An ally is only actionable through its occupant entry — out of the room
    // there's nothing to offer.
    function hasRowMenu(x, kind, selfName) {
        if (kind === "ally") return !!groupAllyOcc(x);
        return !(selfName && String(x.name || "").toLowerCase() === selfName);
    }
    function groupRowActions(x, kind) {
        if (!x) return [];
        var occ = kind === "ally" ? groupAllyOcc(x) : groupMemberOcc(x);
        // In your room: the row is just another face of the occupant — same
        // menu, same handles (heals, wake, yank, orders, targets).
        if (occ) return occupantActions(occ);
        // Out of room (or unseen): only name-keyed, cross-room actions work.
        var acts = [];
        if (kind === "member") {
            var nm = firstWord(String(x.name || ""));
            var self = S.status && String(S.status.name || "").toLowerCase() === nm.toLowerCase();
            if (nm && !self) {
                acts.push({ label: "Tell…", prefill: "tell " + nm + " " });
                regroupActions(nm).forEach(function (a) { acts.push(a); });
            }
        }
        return acts;
    }

    // Regroup spells offered on an away mate's menu, only when the caster knows
    // them — the game enforces mana / range / anti-magic / group-bond itself, so
    // a shown action can still be refused in play. translocate moves you to the
    // mate; summon brings the mate to you.
    function knownSpell(name) {
        var hits = (S.skills || []).filter(function (s) {
            return s.type === "spell" && nameOf(s.name).toLowerCase() === name;
        });
        return hits.length ? hits[0] : null;
    }
    function regroupActions(nm) {
        var acts = [];
        [["translocate", "Translocate to "], ["summon", "Summon "]].forEach(function (p) {
            var s = knownSpell(p[0]);
            if (!s) return;
            var blocked = abilityBlock(s);
            acts.push({
                label: p[1] + nm + (blocked ? " (" + blocked.reason + ")" : ""),
                cmd: "cast '" + p[0] + "' " + nm,
                disabled: !!blocked
            });
        });
        return acts;
    }

    // ------------------------------------------------------------------
    // Who (global online players)
    // ------------------------------------------------------------------
    function renderWho() {
        var w = S.who;
        var admin = adminLevel() >= 21;
        // As a persistent pane (admin profile) Who wears the standard
        // collapsible header like its column neighbors; as an overlay the
        // window chrome already titles it.
        var head = admin ? panelHeader("who", "Who") : null;
        if (!w || !w.players) {
            fill(dom.who, [head, el("div", { class: "panel-empty", text: "—" })]);
            return;
        }
        if (admin && isCollapsed("who")) { fill(dom.who, [head]); return; }
        var list = el("ul", { class: "who-list" });
        w.players.forEach(function (p) {
            var nm = firstWord(p.name);
            var flags = (p.is_my_leader ? " ◂leader" : "") + (p.following_me ? " follower▸" : "");
            var extra = admin ? whoExtraFor(p.name) : null;
            // Staff rows: the name area doubles as the admin-menu opener
            // (data-menu on .who-main only, so Tell/Follow/Group stay plain
            // buttons), and an .who-adm line carries the WhoExtra columns.
            var mainAttrs = { class: "who-main" };
            if (admin) {
                mainAttrs["data-menu"] = "who";
                mainAttrs["data-who"] = nm;
                mainAttrs.role = "button";
                mainAttrs.tabindex = "0";
            }
            var adm = null;
            if (extra) {
                var bits = [];
                if (extra.label) bits.push(el("span", { class: "adm-pill adm-pill--sm", text: extra.label }));
                if (extra.room_name || extra.room_vnum) {
                    bits.push(el("span", { class: "who-adm-room",
                        text: (extra.room_name || "?") + " #" + (extra.room_vnum || "?") }));
                }
                if (extra.idle >= 60) bits.push(el("span", { class: "who-adm-idle", text: "idle " + fmtIdle(extra.idle) }));
                if (extra.invis) bits.push(el("span", { class: "who-adm-invis", text: "invis " + extra.invis }));
                if (extra.snooping) bits.push(el("span", { class: "who-adm-snoop", text: "snooping " + extra.snooping }));
                if (extra.account) bits.push(el("span", { class: "dim", text: extra.account }));
                if (bits.length) adm = el("div", { class: "who-adm" }, bits);
            }
            list.appendChild(el("li", { class: "who-row" }, [
                el("div", mainAttrs, [
                    el("span", { class: "who-name", text: p.name }),
                    el("span", { class: "dim", text: " L" + p.level + " " + p.race + " " + p["class"] }),
                    p.title ? el("div", { class: "who-title", text: p.title }) : null,
                    flags ? el("span", { class: "dim", text: flags }) : null,
                    adm
                ]),
                el("div", { class: "who-act" }, [
                    el("button", { "data-prefill": "tell " + nm + " ", text: "Tell" }),
                    el("button", { "data-cmd": "follow " + nm, text: "Follow" }),
                    el("button", { "data-cmd": "group " + nm, text: "Group" })
                ])
            ]));
        });
        var kids = [head, list];
        if (w.hidden) kids.push(el("div", { class: "who-hidden", text: "+" + w.hidden + " hidden" }));
        fill(dom.who, kids);
    }

    // ------------------------------------------------------------------
    // Zones (staff overlay) — the zones table with live regen countdowns.
    // Server pushes only on real zone-state change; the countdown ticks
    // locally from the snapshot age.
    // ------------------------------------------------------------------
    var zoneFilter = { q: "", unlive: false };

    function zoneRegenText(z, ageMin) {
        if (z.fails > 0) return "try " + (z.fails + 1);
        if (z.elapsed < 0 || !z.lifespan) return "—";
        var elapsed = z.elapsed + ageMin;
        var left = z.lifespan - elapsed;
        return left <= 0 ? "due" : elapsed + "/" + z.lifespan + "m";
    }

    function renderZones() {
        if (!dom.zones) return;
        var zd = S.zones;
        if (!zd || !zd.zones) { fill(dom.zones, el("div", { class: "panel-empty", text: "—" })); return; }

        var hadFocus = document.activeElement && document.activeElement.id === "zn-search";
        var caret = hadFocus ? document.activeElement.selectionStart : null;
        var prevScroll = dom.zones.querySelector(".zn-scroll");
        var savedTop = prevScroll ? prevScroll.scrollTop : 0;

        var ageMin = Math.max(0, Math.floor((Date.now() - (zd._at || Date.now())) / 60000));
        var hereId = (S.builder && S.builder.zone) ? S.builder.zone.id : null;

        var q = zoneFilter.q.trim().toLowerCase();
        var liveCount = 0, unliveCount = 0;
        var rows = zd.zones.filter(function (z) {
            if (z.live) liveCount++; else unliveCount++;
            if (zoneFilter.unlive ? z.live : !z.live) return false;
            if (!q) return true;
            return String(z.id) === q ||
                String(z.name || "").toLowerCase().indexOf(q) !== -1;
        }).sort(function (a, b) { return a.id - b.id; });

        var search = el("input", {
            type: "text", class: "ab-search", id: "zn-search",
            placeholder: "Filter zones…", autocomplete: "off", spellcheck: "false",
            value: zoneFilter.q
        });
        search.addEventListener("input", function () { zoneFilter.q = search.value; renderZones(); });
        var chips = el("div", { class: "ab-chips" }, [
            el("button", { type: "button", class: "ab-chip" + (zoneFilter.unlive ? "" : " on"),
                "data-znlive": "live", text: "Live " + liveCount }),
            el("button", { type: "button", class: "ab-chip" + (zoneFilter.unlive ? " on" : ""),
                "data-znlive": "unlive", text: "Unlive " + unliveCount })
        ]);

        var list = el("div", { class: "zn-scroll" });
        rows.forEach(function (z) {
            var flags = [];
            if (z.occ === "O") flags.push(el("span", { class: "zn-flag", title: "Never occupied since regen tracking", text: "O" }));
            if (z.occ === "S") flags.push(el("span", { class: "zn-flag zn-flag--warn", title: "Occupied since last regen", text: "S" }));
            if (z.noregen) flags.push(el("span", { class: "zn-flag zn-flag--off", text: "noregen" }));
            if (z.skip) flags.push(el("span", { class: "zn-flag zn-flag--off", text: "skip" }));
            if (!z.live) flags.push(el("span", { class: "zn-flag zn-flag--danger", text: "unlive" }));
            if (z.fails > 0) flags.push(el("span", { class: "zn-flag zn-flag--danger", text: "failing" }));

            var meter = null;
            if (z.fails === 0 && z.elapsed >= 0 && z.lifespan > 0) {
                var pct = Math.max(0, Math.min(100, ((z.elapsed + ageMin) / z.lifespan) * 100));
                meter = el("span", { class: "zn-track" }, [
                    el("span", { class: "zn-fill", style: "width:" + pct.toFixed(0) + "%" })
                ]);
            }
            list.appendChild(el("div", {
                class: "zn-row" + (z.id === hereId ? " zn-row--here" : ""),
                "data-menu": "zone", "data-zid": z.id, role: "button", tabindex: "0"
            }, [
                el("span", { class: "zn-id", text: z.id }),
                el("span", { class: "zn-name", text: z.name || "unnamed" }),
                el("span", { class: "zn-flags" }, flags),
                meter,
                el("span", { class: "zn-status", text: zoneRegenText(z, ageMin) })
            ]));
        });
        if (!rows.length) list.appendChild(el("div", { class: "panel-empty", text: "No matching zones" }));

        var kids = [el("div", { class: "ab-controls" }, [search]), chips, list];
        if (zd.truncated) kids.push(el("div", { class: "who-hidden", text: "Zone list truncated — use the zones command" }));
        fill(dom.zones, kids);

        if (hadFocus) {
            var s2 = document.getElementById("zn-search");
            if (s2) { s2.focus(); if (caret != null) s2.setSelectionRange(caret, caret); }
        }
        var scroll2 = dom.zones.querySelector(".zn-scroll");
        if (scroll2) scroll2.scrollTop = savedTop;
    }

    function zoneById(id) {
        var arr = (S.zones && S.zones.zones) || [];
        for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
        return null;
    }

    function zoneActions(z) {
        var acts = [];
        if (adminCap("goto") && z.first) {
            acts.push({ label: "Goto zone (#" + z.first + ")", cmd: "goto " + z.first });
        }
        if (adminCap("regen")) {
            acts.push({ label: "Regen now", cmd: "regen " + z.id, confirm: true, danger: true });
        }
        if (adminCap("purge")) {
            acts.push({ label: "Purge zone", cmd: "purge " + z.id, confirm: true, danger: true });
        }
        acts.push({ label: "Details (terminal)", cmd: "zones " + z.id });
        if (adminCap("admin")) acts.push({ label: "zset…", prefill: "zset " + z.id + " " });
        return acts;
    }

    // ------------------------------------------------------------------
    // Admin panel (staff overlay, Eternal+) — the `admin` menu as controls.
    // Every button sends the matching `admin …` subcommand; the game's own
    // gates re-validate (season/autocycle are Forger-only inner gates the
    // feed mirrors as can_season).
    // ------------------------------------------------------------------
    function fmtEta(unixSecs) {
        var left = Math.floor(unixSecs - Date.now() / 1000);
        if (left <= 0) return "expired";
        var d = Math.floor(left / 86400), h = Math.floor((left % 86400) / 3600);
        return d > 0 ? d + "d " + h + "h" : h + "h " + Math.floor((left % 3600) / 60) + "m";
    }

    function renderAdminPanel() {
        if (!dom.admin) return;
        var p = S.adminPanel;
        if (!p) { fill(dom.admin, el("div", { class: "panel-empty", text: "—" })); return; }
        var kids = [];
        function section(t) { kids.push(el("div", { class: "ap-h", text: t })); }
        function row(label, value, valueClass, actions) {
            kids.push(el("div", { class: "ap-row" }, [
                el("span", { class: "ap-label", text: label }),
                value != null ? el("span", { class: "ap-value" + (valueClass ? " " + valueClass : ""), text: value }) : null,
                actions ? el("span", { class: "ap-act" }, actions) : null
            ]));
        }
        function btn(label, attrs) {
            attrs = attrs || {};
            attrs.type = "button";
            attrs.class = "hud-btn" + (attrs.class ? " " + attrs.class : "");
            attrs.text = label;
            return el("button", attrs);
        }

        section("Game state");
        row("Maintenance", p.maintenance ? "On" : "Off", p.maintenance ? "ap-on-danger" : "ap-dim", [
            // Enabling walks through the game's own y/N prompt in the
            // terminal — the two-tap arm here is the first fence, not the last.
            btn(p.maintenance ? "End" : "Start…", { "data-confirm-cmd": "admin maintenance" })
        ]);
        row("Beta", null, null, ["open", "closed", "off"].map(function (b) {
            return btn(b, {
                class: "ab-chip" + (p.beta === b ? " on" : ""),
                "data-cmd": "admin beta " + b
            });
        }));
        var mp = Number(p.multiplay) || 0;
        row("Multiplay", String(mp), null, [
            btn("−", mp > 0 ? { "data-cmd": "admin multiplay " + (mp - 1) } : { disabled: true }),
            btn("+", mp < 3 ? { "data-cmd": "admin multiplay " + (mp + 1) } : { disabled: true })
        ]);
        row("New features", p.features ? "On" : "Off", p.features ? "" : "ap-dim", [
            btn("Toggle", { "data-cmd": "admin features" })
        ]);
        row("AutoCycle", (p.autocycle ? "On" : "Off"), p.autocycle ? "" : "ap-dim",
            p.can_season ? [btn("Toggle", { "data-cmd": "admin autocycle" })] : null);

        if (p.season) {
            section("Season " + p.season.id + (p.can_season ? "" : " (Forger controls hidden)"));
            row("State", p.season.state, p.season.state === "normal" ? "" : "ap-on-danger", null);
            row("Enigma", p.season.enigma, null,
                p.can_season ? [btn("Next…", { "data-prefill": "admin season nextenigma " })] : null);
            if (p.season.next_enigma) row("Next enigma", p.season.next_enigma, "ap-dim", null);
            row("Expires", fmtEta(p.season.expires), null, p.can_season ? [
                btn("Cycle…", { class: "ap-danger", "data-confirm-cmd": "admin season cycle" }),
                btn("Start…", { "data-confirm-cmd": "admin season start" })
            ] : null);
        }

        section("World");
        row("Hour", (p.hour < 10 ? "0" : "") + p.hour + ":00", null, [
            btn("Set…", { "data-prefill": "admin time " })
        ]);
        (p.moons || []).forEach(function (m) {
            row(m.name, m.phase_name, "ap-dim", [
                btn("Set…", { "data-prefill": "admin moon " + m.name.toLowerCase() + " " })
            ]);
        });
        row("Overrides", null, null, [
            btn("Clear moon overrides", { "data-confirm-cmd": "admin moon clear" })
        ]);

        section("Lookups");
        row("Reports", null, null, [
            btn("Player…", { "data-prefill": "admin player " }),
            btn("Account…", { "data-prefill": "admin account " }),
            btn("Weekly…", { "data-confirm-cmd": "admin weekly" }),
            btn("Nodes", { "data-cmd": "admin view nodes" })
        ]);

        fill(dom.admin, kids);
    }

    // ------------------------------------------------------------------
    // Inspector (staff overlay) — the last Admin.Stat payload, organized.
    // Kind-discriminated renderer; every vnum-bearing row offers a
    // drill-down `stat`.
    // ------------------------------------------------------------------
    function insH(text) { return el("div", { class: "ap-h", text: text }); }
    function insKv(rows) {
        return el("div", { class: "ins-kv" }, rows.filter(Boolean).map(function (r) {
            return el("div", { class: "ins-kv-row" }, [
                el("span", { class: "ins-k", text: r[0] }),
                el("span", { class: "ins-v" + (r[2] ? " " + r[2] : ""), text: String(r[1]) })
            ]);
        }));
    }
    function pool(t) { return t[0] + "/" + t[1] + (t[2] ? " (" + (t[2] > 0 ? "+" : "") + t[2] + ")" : ""); }

    function renderInspector() {
        if (!dom.inspect) return;
        var d = S.adminStat;
        if (!d) { fill(dom.inspect, el("div", { class: "panel-empty", text: "Run stat <target> to inspect something." })); return; }
        var kids = [];
        if (d.kind === "person") {
            kids.push(el("div", { class: "ins-head" }, [
                el("span", { class: "ins-name", text: d.name }),
                el("span", { class: "dim", text: " L" + d.level + (d.is_player ? (" " + d.race + " " + d["class"]) : (" mob #" + d.vnum)) }),
                el("span", { class: "ins-pos", text: d.position || "" })
            ]));
            kids.push(insH("Pools"));
            kids.push(insKv([
                ["HP", pool(d.hp)], ["Mana", pool(d.mana)],
                ["Move", pool(d.mv)], ["Favor", pool(d.fp)]
            ]));
            kids.push(insH("Combat"));
            kids.push(insKv([
                ["Weapon", d.wpn[0] + "d" + d.wpn[1] + "+" + d.wpn[2]],
                ["Critical", (d.crit[0] / 10).toFixed(1) + "% (+" + d.crit[1] + "%)"],
                ["Expertise", d.expertise[0] + " (+" + d.expertise[1] + ")"],
                ["Saves", "Fort " + d.saves.fort[0] + (d.saves.fort[1] ? "+" + d.saves.fort[1] : "") +
                          " · Ref " + d.saves.ref[0] + (d.saves.ref[1] ? "+" + d.saves.ref[1] : "") +
                          " · Wil " + d.saves.wil[0] + (d.saves.wil[1] ? "+" + d.saves.wil[1] : "")],
                ["Edge", d.edge[0] + "/" + d.edge[1]],
                (d.charges && (d.charges.animist || d.charges.soulweaver)) ?
                    ["Charges", "Animist " + d.charges.animist + " · Soulweaver " + d.charges.soulweaver] : null
            ]));
            kids.push(insH("Session"));
            kids.push(insKv([
                ["Carrying", d.carrying.n + " items · " + d.carrying.kg + "/" + d.carrying.max_kg + "kg" +
                             (d.carrying.move_pct ? " (" + (d.carrying.move_pct > 0 ? "+" : "") + d.carrying.move_pct + "% move)" : "")],
                d.idle >= 0 ? ["Idle", fmtIdle(d.idle)] : null,
                d.is_player ? ["Online", fmtIdle(d.online)] : null,
                d.is_player ? ["Age", d.age.yr + "yr " + d.age.mon + "mon"] : null,
                d.leader ? ["Leader", d.leader] : null,
                d.fighting ? ["Fighting", d.fighting, "ins-danger"] : null,
                (d.followers || []).length ? ["Followers", d.followers.join(", ")] : null
            ]));
            if (d.account) {
                kids.push(insH("Account"));
                kids.push(insKv([
                    ["Name", d.account.name], ["Email", d.account.email],
                    ["Id", d.account.id], ["Online chars", d.account.num_online],
                    d.xp_bonus ? ["XP bonus", d.xp_bonus] : null
                ]));
            }
            if (d.upgrades) {
                var ups = (d.upgrades.remort || []).filter(function (u) { return u[1]; });
                var aups = (d.upgrades.account || []).filter(function (u) { return u[1]; });
                kids.push(insH("Upgrades"));
                if (!ups.length && !aups.length) {
                    kids.push(el("div", { class: "panel-empty", text: "none" }));
                } else {
                    kids.push(insKv(ups.concat(aups)));
                }
            }
            if ((d.spells || []).length) {
                kids.push(insH("Spells in effect"));
                kids.push(insKv(d.spells.map(function (s) {
                    return [s.name, s.secs > 0 ? fmtIdle(s.secs) : "—"];
                })));
            }
        } else if (d.kind === "object") {
            kids.push(el("div", { class: "ins-head" }, [
                el("span", { class: "adm-vnum", text: "#" + d.vnum }),
                el("span", { class: "ins-name", text: " " + d.name }),
                el("span", { class: "dim", text: " (" + d.keyword + ") · " + d.type + (d.dirty ? " · DIRTY" : "") })
            ]));
            kids.push(insH("Values"));
            kids.push(insKv([
                ["Weight / size", d.weight + " / " + d.size],
                ["Set / true value", d.set_value + " / " + d.true_value],
                ["vals", d.vals.join(" ")],
                ["Min level", d.min_level + (d.min_level_diff ? " (" + (d.min_level_diff > 0 ? "+" : "") + d.min_level_diff + " vs template)" : "")],
                d.owner != null ? ["Owner", d.owner] : null,
                d.bound_secs != null ? ["Bound", fmtIdle(d.bound_secs) + " left"] : null,
                d.load_on ? ["Load on", d.load_on] : null,
                d.home_zone ? ["Home zone", d.home_zone.name + " (" + d.home_zone.id + ")"] : null,
                d.timer ? ["Timer", d.timer] : null,
                ["State", d.state],
                d.func ? ["Func", d.func] : null,
                d.enchant ? ["Enchant", d.enchant] : null,
                d.grant_skill ? ["Grants", d.grant_skill] : null,
                d.bonus_damage ? ["Bonus damage", d.bonus_damage.force + " (" + d.bonus_damage.num + "d" + d.bonus_damage.size + ")"] : null
            ]));
            if ((d.mods || []).length || (d.auras || []).length) {
                kids.push(insH("Mods"));
                kids.push(insKv((d.mods || []).map(function (m) {
                    return [m.slot, m.value + (m.live != null && String(m.live) !== m.value ? " (live " + m.live + ")" : "")];
                }).concat((d.auras || []).map(function (a) {
                    return ["Aura · " + a.slot, a.value];
                }))));
            }
            if ((d.wear || []).length) kids.push(el("div", { class: "who-adm", text: "Wear: " + d.wear.join(" ") }));
            if ((d.flags || []).length) kids.push(el("div", { class: "who-adm", text: "Flags: " + d.flags.join(" ") }));
            kids.push(el("div", { class: "ap-row" }, [
                el("span", { class: "ap-act" }, [
                    el("button", { type: "button", class: "hud-btn", "data-prefill": "set o ", text: "set o …" })
                ])
            ]));
        } else if (d.kind === "room") {
            kids.push(el("div", { class: "ins-head" }, [
                el("span", { class: "ins-name", text: d.name }),
                el("span", { class: "dim", text: " #" + d.vnum + (d.zone ? " · " + d.zone.name + " (" + d.zone.id + ")" : "") })
            ]));
            kids.push(insH("People"));
            (d.people || []).forEach(function (p2) {
                kids.push(el("div", { class: "ins-row" }, [
                    el("span", { class: "ins-name", text: p2.name }),
                    p2.vnum ? el("span", { class: "dim", text: " #" + p2.vnum }) : null,
                    el("span", { class: "ap-act" }, [
                        el("button", { type: "button", class: "hud-btn", "data-cmd": "stat " + firstWord(p2.keyword), text: "Stat" })
                    ])
                ]));
            });
            if (!(d.people || []).length) kids.push(el("div", { class: "panel-empty", text: "nobody" }));
            kids.push(insH("Objects"));
            (d.objects || []).forEach(function (o2) {
                kids.push(el("div", { class: "ins-row" }, [
                    el("span", { class: "ins-name", text: o2.name }),
                    el("span", { class: "dim", text: " #" + o2.vnum }),
                    el("span", { class: "ap-act" }, [
                        el("button", { type: "button", class: "hud-btn", "data-cmd": "stat " + firstWord(o2.keyword), text: "Stat" })
                    ])
                ]));
            });
            if (!(d.objects || []).length) kids.push(el("div", { class: "panel-empty", text: "nothing" }));
        } else {
            kids.push(el("div", { class: "panel-empty", text: "—" }));
        }
        fill(dom.inspect, kids);
    }

    // ------------------------------------------------------------------
    // Chat (hot path) — a persistent pane that earns its place vs. the terminal
    // via a category filter over the log + a channel-targeted input (pick a
    // channel, type, it routes without the verb). Layout: header · filter tabs ·
    // scrolling log · input. See decisions.md 2026-07-19 (HUD chat).
    // ------------------------------------------------------------------
    // Fold the game's channel labels into the three filter buckets. Reply/Ask
    // ride MSG_TELL (label "Tell"); death/level notices ride MSG_GTELL ("Group").
    function chatCat(channel) {
        var c = String(channel || "").toLowerCase();
        if (c === "tell" || c === "whisper") return "tells";
        if (c === "group") return "group";
        return "public";   // world/bazaar/recruit/say/shout/yell/system/imm/…
    }
    // The line text is a fully-rendered game line; global channels bake in a
    // "[World] " prefix that our own colour-coded tag already conveys — strip it.
    function chatText(t) {
        return String(t == null ? "" : t).replace(/^\[[^\]\r\n]{1,24}\]\s+/, "");
    }
    function chatShows(c) { return chatFilter === "all" || chatCat(c.channel) === chatFilter; }
    function chatLine(c) {
        var cat = chatCat(c.channel);
        return el("div", { class: "chat-line" }, [
            el("span", { class: "chat-ch ch-" + cat, text: c.channel || "•" }), " ",
            el("span", { class: "chat-txt", text: chatText(c.text) })
        ]);
    }
    function appendChat(c) {
        if (!dom.chatLog || !chatShows(c)) return;   // filtered lines wait in S.chat
        var empty = dom.chatLog.querySelector(".panel-empty");
        if (empty) dom.chatLog.removeChild(empty);
        dom.chatLog.appendChild(chatLine(c));
        while (dom.chatLog.children.length > CHAT_MAX) dom.chatLog.removeChild(dom.chatLog.firstChild);
        if (chatPinned) dom.chatLog.scrollTop = dom.chatLog.scrollHeight;
    }
    function chatPlaceholder() {
        for (var i = 0; i < CHAT_SEND.length; i++) {
            if (CHAT_SEND[i][1] === chatChannel) return "message #" + CHAT_SEND[i][0].toLowerCase() + "…";
        }
        return "message…";
    }
    function setChatFilter(f) {
        if (CHAT_CATS.indexOf(f) === -1 || f === chatFilter) return;
        chatFilter = f;
        try { localStorage.setItem("ishar.chatFilter", f); } catch (e) {}
        renderChat();
    }
    function sendChat(input) {
        var text = String(input.value == null ? "" : input.value)
            .replace(/[\r\n\x00]+/g, " ").trim().slice(0, 400);
        input.value = "";
        if (!text) return;
        var ok = CHAT_SEND.some(function (o) { return o[1] === chatChannel; });
        if (ok) api.send(chatChannel + " " + text);
        input.focus();   // api.send steals focus to the main input on desktop
    }
    function chatFilterTabs() {
        return el("div", { class: "chat-tabs", role: "tablist" }, CHAT_CATS.map(function (k) {
            var on = chatFilter === k;
            return el("button", {
                type: "button", class: "chat-tab" + (on ? " on" : ""),
                "aria-pressed": on ? "true" : "false",
                text: k.charAt(0).toUpperCase() + k.slice(1),
                onclick: function () { setChatFilter(k); }
            });
        }));
    }
    function chatInputRow() {
        var sel = el("select", { class: "chat-ch-select", "aria-label": "Channel to send on" },
            CHAT_SEND.map(function (o) {
                return el("option", { value: o[1], selected: o[1] === chatChannel, text: o[0] });
            }));
        var input = el("input", {
            type: "text", class: "chat-msg", "aria-label": "Message",
            autocomplete: "off", enterkeyhint: "send", placeholder: chatPlaceholder()
        });
        sel.addEventListener("change", function () {
            chatChannel = sel.value;
            try { localStorage.setItem("ishar.chatChannel", chatChannel); } catch (e) {}
            input.placeholder = chatPlaceholder();
        });
        var form = el("form", { class: "chat-in" }, [sel, input]);
        form.addEventListener("submit", function (e) { e.preventDefault(); sendChat(input); });
        return form;
    }
    // The log follows its newest line until the player scrolls up. "At the
    // bottom" is remembered from the player's last scroll, not measured when
    // needed: the log shares its column with Tracked Spells, so a spell
    // landing or dropping resizes it and a fresh measurement would read that
    // as having scrolled away.
    var chatPinned = true, chatResize = null;
    function pinChatLog(log) {
        chatPinned = true;
        log.scrollTop = log.scrollHeight;
        log.addEventListener("scroll", function () {
            chatPinned = log.scrollTop + log.clientHeight >= log.scrollHeight - 40;
        }, { passive: true });
        if (chatResize) chatResize.disconnect();
        if (typeof ResizeObserver === "undefined") return;
        chatResize = new ResizeObserver(function () {
            if (chatPinned) log.scrollTop = log.scrollHeight;
        });
        chatResize.observe(log);
    }
    function renderChat() {
        if (!dom.chat) return;
        var head = panelHeader("chat", "Chat", false);
        var col = isCollapsed("chat");
        dom.chat.classList.toggle("collapsed", col);
        if (col) { dom.chatLog = null; fill(dom.chat, [head]); return; }
        var shown = chatFilter === "all" ? S.chat : S.chat.filter(chatShows);
        var emptyText = S.chat.length
            ? "Nothing in " + chatFilter.charAt(0).toUpperCase() + chatFilter.slice(1) + "."
            : "No messages yet.";
        var log = el("div", { class: "chat-log" }, shown.length
            ? shown.map(chatLine)
            : el("div", { class: "panel-empty", text: emptyText }));
        dom.chatLog = log;
        fill(dom.chat, [head, chatFilterTabs(), log, chatInputRow()]);
        pinChatLog(log);
    }

    // ------------------------------------------------------------------
    // Abilities: the target-aware command + shared usability logic.
    // ------------------------------------------------------------------
    // The exact command to invoke an ability, or null if it can't be actively
    // used (passive / craft / enchant). Mirrors the game's real syntax rather
    // than reconstructing a bare verb from the name.
    function abilityCommand(s) {
        var nm = nameOf(s.name);
        // Metamagic modes: the skill is named "Metamagic: Clarity" but invoked
        // as "metamagic clarity".
        var mm = nm.match(/^Metamagic:\s*(.+)$/i);
        if (mm) return "metamagic " + mm[1].toLowerCase();
        if (s.type === "passive" || s.type === "craft" || s.type === "enchant") return null;
        if (s.type === "spell") {
            var base = "cast '" + nm + "'";
            if (s.target_type === "offensive" && S.tgtHostile) return base + " " + S.tgtHostile.handle;
            if (s.target_type === "defensive" && S.tgtFriendly) return base + " " + S.tgtFriendly.handle;
            return base;
        }
        // Every skill invokes through the "action" parser (the one spells use),
        // not a bare verb: uniform so a multi-word name isn't misread as
        // command+arg ("Shield Slam" → "shield" + "slam") and a single-word
        // skill can't be shadowed by a same-named command. Offensive/defensive
        // skills inherit the ⚔/✚ target exactly like spells, so a hotkeyed
        // backstab lands on the set foe instead of firing bare.
        var cmd = "action " + nm;
        if (s.target_type === "offensive" && S.tgtHostile) return cmd + " " + S.tgtHostile.handle;
        if (s.target_type === "defensive" && S.tgtFriendly) return cmd + " " + S.tgtFriendly.handle;
        return cmd;
    }
    function abilityUsable(s) { return abilityCommand(s) != null; }
    // Why a skill is unusable right now (or null). cd in seconds.
    function abilityBlock(s) {
        var t = now();
        var exp = S.cooldownExpiry[s.id];
        var cd = (exp && exp > t) ? Math.ceil(exp - t) : 0;
        if (cd > 0) return { cd: cd, reason: cd + "s" };
        if (s.usable === false || S.usable[s.id] === false) return { cd: 0, reason: "unavailable" };
        var v = S.vitals;
        if (s.type === "spell" && v && v.mp != null) {
            // The game blocks a cast when current mana (SPTS) < the spell's
            // energy cost, so gate on the actual points (issue #1801). The
            // `mana` field is that exact cost; prefer it. The older `mana_pct`
            // is a rounded cost% compared to a rounded mana% — lossy enough to
            // falsely block a spell the player can afford — so it's only the
            // fallback for the window before the game emits `mana`.
            if (s.mana != null) {
                if (Number(s.mana) > Number(v.mp)) return { cd: 0, reason: "low mana" };
            } else if (v.maxmp > 0 && s.mana_pct != null) {
                var manaPct = Math.round(Number(v.mp) / v.maxmp * 100);
                if (s.mana_pct > manaPct) return { cd: 0, reason: "low mana" };
            }
        }
        // Edge is a combat-built pool near zero out of combat; gate on the live
        // value so a skill greyed while it's empty frees the moment enough edge
        // is earned. The game omits edge affordability from `usable` for exactly
        // this reason (isharmud/ishar-mud#1857), so this is the sole authority.
        if (v && v.edge != null && s.edge != null && Number(s.edge) > 0
            && Number(s.edge) > Number(v.edge)) {
            return { cd: 0, reason: "low edge" };
        }
        if (v && v.position && s.min_position && posRank(v.position) < posRank(s.min_position)) {
            return { cd: 0, reason: s.min_position };
        }
        return null;
    }
    function catClass(s) {
        return "cat-" + String(s.category || (s.type === "spell" ? "misc" : "skill")).replace(/[^a-zA-Z0-9_-]/g, "");
    }

    // ------------------------------------------------------------------
    // The WoW-style action bar (bottom of the HUD)
    // ------------------------------------------------------------------
    // Two modes:
    //   • custom  — the player has pinned at least one skill; the bar shows their
    //               numbered slots (fixed positions, hotkey-addressable), paged.
    //   • auto    — nothing pinned yet; a capped set of usable damage/heal skills
    //               is offered so the bar is useful out of the box. Pinning any
    //               skill (★ / "Add to bar") switches to custom mode.
    var hotbarNodes = {};   // render-key -> { btn, cdEl?, id?, idx?, empty? }
    function skillById(id) {
        id = String(id);
        var list = S.skills || [];
        for (var i = 0; i < list.length; i++) if (String(list[i].id) === id) return list[i];
        return null;
    }
    function skillByKey(key) {
        if (!key) return null;
        var list = S.skills || [];
        for (var i = 0; i < list.length; i++) if (slotKeyOf(list[i]) === key) return list[i];
        return null;
    }
    // Auto mode: damage and heal first, in feed order, capped to a page.
    // Membership never depends on what is castable this second — a slot that
    // vanished while resting, drained or cooling down read as the bar losing
    // its icons. Blocked slots dim in place (tickHotbar), like pinned ones.
    function autoSuggestions() {
        var rank = { damage: 0, heal: 1, misc: 2 };
        function r(x) { return rank[x.category] == null ? 3 : rank[x.category]; }
        return (S.skills || [])
            .filter(function (x) { return x.type === "spell" || x.type === "skill"; })
            .map(function (x, i) { return { x: x, i: i }; })
            .sort(function (p, q) { return r(p.x) - r(q.x) || p.i - q.i; })
            .slice(0, SLOTS_PER_PAGE)
            .map(function (p) { return p.x; });
    }
    // How many pages hold at least one assigned slot (custom mode).
    function usedPages() {
        var mx = -1;
        for (var i = 0; i < slots.length; i++) if (slots[i]) mx = Math.max(mx, pageOfIndex(i));
        return mx + 1;
    }
    function renderHotbar() {
        hideTip();                       // a rebuild orphans the tip's anchor
        hotbarNodes = {};
        while (dom.hotbar.firstChild) dom.hotbar.removeChild(dom.hotbar.firstChild);
        var tools = [];
        var custom = anyAssigned();
        dom.hotbar.classList.toggle("custom", custom);
        // Edit mode only makes sense once there are real slots to move.
        dom.hotbar.classList.toggle("editing", custom && !barLocked);
        if (barLocked) pickedSlot = null;
        var entries = [];   // { s, key, idx, label, empty }

        if (custom) {
            var pages = Math.max(1, usedPages());
            hotbarPage = clamp(hotbarPage, 0, pages - 1);
            tools.push(buildLock());
            if (pages > 1) tools.push(buildPager(pages));
            var base = hotbarPage * SLOTS_PER_PAGE;
            var last = base;   // render through the last filled slot (trim trailing empties)
            for (var i = base; i < base + SLOTS_PER_PAGE; i++) if (slots[i]) last = i;
            for (var j = base; j <= last; j++) {
                entries.push({ v: slots[j], idx: j, label: slotLabel(j), empty: !slots[j] });
            }
        } else {
            hotbarPage = 0;
            tools.push(buildBarSetup());
            autoSuggestions().forEach(function (s, i) {
                entries.push({ v: slotKeyOf(s), s: s, idx: i, label: slotLabel(i), empty: false });
            });
        }

        // Lock + pager lead the bar on desktop and share the attack row on the
        // phone deck, so every deck slot cell is a real slot.
        if (dom.bartools) fill(dom.bartools, tools);
        if (!entries.length) { dom.hotbar.classList.add("empty"); return; }
        dom.hotbar.classList.remove("empty");
        entries.forEach(function (e) { dom.hotbar.appendChild(buildSlot(e, custom)); });
        tickHotbar();
    }
    function buildPager(pages) {
        return el("button", {
            type: "button", class: "skill skill--pager", "data-pager": "1",
            "data-tip": "Bar " + (hotbarPage + 1) + "/" + pages + " · switch (Alt+`)",
            "aria-label": "Switch action bar page, currently " + (hotbarPage + 1) + " of " + pages
        }, [
            iconSvg("gears", "gi skill-icon"),
            el("span", { class: "skill-key", text: (hotbarPage + 1) + "/" + pages })
        ]);
    }
    // Auto mode's one tool: the way from a suggested bar to your own.
    function buildBarSetup() {
        return el("button", {
            type: "button", class: "skill skill--setup overlay-opener", "data-act": "bar-setup",
            "data-tip": "Choose what goes on the bar — star abilities to pin them",
            "aria-label": "Choose abilities for the action bar"
        }, [biSvg("plus-lg", "bi skill-icon")]);
    }
    // The lock toggle: locked fires on tap, unlocked is edit mode (rearrange).
    function buildLock() {
        var open = !barLocked;
        return el("button", {
            type: "button", class: "skill skill--lock" + (open ? " on" : ""), "data-lock": "1",
            "data-tip": open ? "Unlocked · drag or tap slots to rearrange" : "Locked · tap to edit the bar",
            "aria-label": open ? "Lock action bar (rearranging enabled)" : "Unlock action bar to rearrange",
            "aria-pressed": open ? "true" : "false"
        }, [iconSvg(open ? "padlock-open" : "padlock", "gi skill-icon")]);
    }
    function buildSlot(e, custom) {
        var v = e.v;
        if (e.empty || v == null) return buildEmptySlot(e);
        if (isItemSlot(v)) return buildItemSlot(v, e, custom);
        // A pinned skill whose feed hasn't arrived yet renders as an empty
        // placeholder until Char.Skills fills it in.
        var s = e.s || skillByKey(v);
        if (!s) return buildEmptySlot(e, v);
        var editing = custom && !barLocked;
        var btn = el("button", {
            type: "button", class: "skill " + catClass(s) + (e.idx === pickedSlot ? " picked" : ""),
            "data-ability": s.id, "data-menu": "ability",
            "data-slot": custom ? e.idx : null, "data-key": e.label, draggable: editing ? "true" : null,
            "aria-label": e.label + ": " + s.name
        }, [
            iconSvg(iconName(s), "gi skill-icon"),
            el("span", { class: "skill-sweep", "aria-hidden": "true" }),
            el("span", { class: "skill-key", text: e.label }),
            el("span", { class: "skill-name", "aria-hidden": "true", text: nameOf(s.name) }),
            el("span", { class: "skill-cd" })
        ]);
        hotbarNodes["s" + e.idx] = {
            btn: btn, cdEl: btn.querySelector(".skill-cd"),
            sweepEl: btn.querySelector(".skill-sweep"), id: String(s.id), idx: e.idx
        };
        return btn;
    }
    // Empty numbered placeholder — a visible drop/assign target in custom mode.
    // `gone` is a pinned ability the skills feed doesn't list — one this
    // character no longer has (a Fated's set changes with each life). It keeps
    // its name so the slot explains itself instead of reading as a lost icon.
    function buildEmptySlot(e, gone) {
        gone = (typeof gone === "string" && (S.skills || []).length) ? gone : null;
        var eb = el("button", {
            type: "button", class: "skill skill--empty" + (gone ? " skill--gone" : ""),
            "data-slot": e.idx, "data-menu": "slot",
            "aria-label": gone ? "Slot " + e.label + ": " + gone + ", not available on this character"
                               : "Empty slot " + e.label,
            "data-tip": gone ? gone + " · not on this character now — tap to replace"
                             : "Slot " + e.label + " · empty — pin a skill or item, or drag here"
        }, [el("span", { class: "skill-key", text: e.label }),
            gone ? el("span", { class: "skill-name", "aria-hidden": "true", text: gone }) : null]);
        hotbarNodes["e" + e.idx] = { btn: eb, empty: true };
        return eb;
    }
    // A pinned item (a consumable): the same slot chrome, a type-picked glyph, a
    // live count in the corner (tickHotbar), and a keyword command it fires.
    function buildItemSlot(v, e, custom) {
        var editing = custom && !barLocked;
        var useLabel = (TYPE_VERB_LABEL[TYPE_VERB[v.otype]] || "Use") + " " + (v.name || v.cmd);
        var btn = el("button", {
            type: "button", class: "skill skill--item" + (e.idx === pickedSlot ? " picked" : ""),
            "data-item-slot": "1", "data-menu": "itemslot",
            "data-slot": custom ? e.idx : null, "data-key": e.label, draggable: editing ? "true" : null,
            "aria-label": e.label + ": " + useLabel, "data-tip": useLabel
        }, [
            iconSvg(hasIcon(v.icon) ? v.icon : itemIcon(v.otype, v.name), "gi skill-icon"),
            el("span", { class: "skill-key", text: e.label }),
            el("span", { class: "skill-name", "aria-hidden": "true", text: v.name || v.cmd }),
            el("span", { class: "skill-count", hidden: true })
        ]);
        hotbarNodes["i" + e.idx] = {
            btn: btn, countEl: btn.querySelector(".skill-count"),
            item: true, vnum: (v.vnum != null ? v.vnum : null), cmd: v.cmd, idx: e.idx
        };
        return btn;
    }
    function tickHotbar() {
        var invCounts = null;   // computed once, only if there's an item slot
        Object.keys(hotbarNodes).forEach(function (key) {
            var n = hotbarNodes[key];
            if (!n) return;
            // Item slots: live count by vnum, grey out at zero stock.
            if (n.item) {
                if (invCounts == null) invCounts = inventoryVnumCounts();
                var c = n.vnum != null ? (invCounts[n.vnum] || 0) : null;
                n.off = (c === 0);
                n.btn.classList.toggle("off", c === 0);
                if (n.countEl) {
                    n.countEl.hidden = (c == null);
                    n.countEl.textContent = (c == null) ? "" : String(c);
                }
                return;
            }
            if (n.empty) return;
            var s = skillById(n.id);
            if (!s) return;
            var blk = abilityBlock(s);
            var cd = blk ? blk.cd : 0;
            // A non-cooldown block (mana / edge / min-position) shows its reason
            // instead of a timer, so a blocked slot isn't a silent dead tap.
            var reason = (blk && cd === 0)
                ? (blk.reason === "low mana" ? "mana"
                    : blk.reason === "low edge" ? "edge"
                    : blk.reason === "unavailable" ? "" : blk.reason)
                : "";
            n.btn.classList.toggle("off", !!blk);
            n.btn.classList.toggle("cooling", cd > 0);
            n.btn.classList.toggle("blocked", !!(blk && cd === 0 && reason));
            n.cdEl.textContent = cd > 0 ? String(cd) : reason;
            // Radial cooldown sweep: fraction remaining, from the approximate total.
            if (n.sweepEl) {
                var tot = cd > 0 ? Number(S.cooldownTotal[s.id]) || 0 : 0;
                var frac = (tot > 0) ? clamp01((S.cooldownExpiry[s.id] - now()) / tot) : 0;
                n.sweepEl.style.setProperty("--sweep", (frac * 360).toFixed(1) + "deg");
                n.btn.classList.toggle("sweeping", frac > 0);
            }
            // The slot face stays icon + number only; verbose detail lives in the
            // hover/focus tooltip (desktop) and the long-press menu (touch). If the
            // tip is open on this slot, refresh it so a running cooldown ticks.
            if (tipAnchor === n.btn) showTip(n.btn, skillTipData(s, n.btn.getAttribute("data-key")));
        });
    }
    function clamp01(x) { return Math.max(0, Math.min(1, x)); }
    // Cycle to the next used page of the action bar (custom mode only).
    function flipHotbarPage() {
        var pages = Math.max(1, usedPages());
        if (pages < 2) return;
        hotbarPage = (hotbarPage + 1) % pages;
        renderHotbar();
    }
    // Lock ⇄ unlock. Unlocked (edit mode) rearranges on tap/drag instead of firing.
    function toggleBarLock() {
        barLocked = !barLocked;
        try { localStorage.setItem("ishar.barUnlocked", barLocked ? "0" : "1"); } catch (e) {}
        pickedSlot = null;
        renderHotbar();
    }
    // Tap-to-swap (works on mouse + touch): pick a slot, then tap its
    // destination. Index-based, so it moves a skill or item slot alike.
    function pickOrPlace(idx) {
        if (pickedSlot == null) {
            if (!slots[idx]) return;            // nothing to pick up in an empty slot
            pickedSlot = idx;
        } else if (pickedSlot === idx) {
            pickedSlot = null;                  // tap the picked slot again to cancel
        } else {
            var from = pickedSlot;
            pickedSlot = null;
            swapSlots(from, idx); return;       // swapSlots re-renders
        }
        renderHotbar();
    }
    // Fire the Nth visible slot (0-based) as if tapped. Used by the hotkeys.
    function fireSlot(n) {
        if (!barLocked) return false;   // edit mode: hotkeys don't cast
        var idx = anyAssigned() ? hotbarPage * SLOTS_PER_PAGE + n : n;
        var inode = hotbarNodes["i" + idx];   // item slot
        if (inode) {
            if (!inode.off) sendCmd(inode.cmd);   // out of stock: no-op, but flash
            flashSlot(inode.btn);
            return true;
        }
        var node = hotbarNodes["s" + idx];
        if (!node) return false;
        var s = skillById(node.id);
        if (!s) return false;
        if (abilityBlock(s)) { flashSlot(node.btn); return true; }   // on cooldown / blocked: no-op, but flash
        var cmd = abilityCommand(s);
        if (cmd) { sendCmd(cmd); flashSlot(node.btn); return true; }
        return false;
    }
    // Brief press feedback so a keyboard fire is visible on the bar.
    function flashSlot(btn) {
        if (!btn) return;
        btn.classList.add("fired");
        setTimeout(function () { btn.classList.remove("fired"); }, 180);
    }

    // ------------------------------------------------------------------
    // Attack cluster (#hud-attack) — the persistent attack/assist tile plus
    // the ⚔ target chip that feeds it. Heads the action row so target and
    // act sit together, and stays visible on phones (the vitals target
    // chips are desktop-only).
    // ------------------------------------------------------------------
    function buildAttack() {
        if (!dom.attack) return;
        dom.attackBtn = el("button", {
            type: "button", class: "skill skill--attack", "data-act": "attack"
        }, [
            iconSvg("crossed-swords", "gi skill-icon"),
            el("span", { class: "skill-key", text: "A" })
        ]);
        // Order-followers tile: sits between the attack tile and the target
        // chip so both act-on-the-⚔-target controls share the one readout.
        // Hidden until a loyal follower is present (nothing to command).
        dom.orderBtn = el("button", {
            type: "button", class: "skill skill--order", "data-act": "order-followers", hidden: true
        }, [
            iconSvg("wolf-howl", "gi skill-icon"),
            el("span", { class: "skill-key", text: "O" })
        ]);
        dom.attackChip = el("span", { class: "atk-chip" });
        dom.attack.appendChild(dom.attackBtn);
        dom.attack.appendChild(dom.orderBtn);
        dom.friendBtn = el("button", { type: "button", class: "atk-tgt atk-friend", "data-act": "cycle-friend", hidden: true });
        dom.attack.appendChild(dom.attackChip);
        dom.attack.appendChild(dom.friendBtn);
        updateAttack();
    }
    function updateAttack(pulse, pulseFriend) {
        if (!dom.attackBtn) return;
        dom.attack.hidden = !S.connected;
        var t = S.tgtHostile;
        dom.attackBtn.classList.toggle("armed", !!t);
        dom.attackBtn.setAttribute("aria-label",
            (t ? "Attack " + t.desc : "Assist — join your group's fight") + " (Alt+A)");
        if (dom.orderBtn) {
            // Only when there's a follower to command; armed once a ⚔ target
            // gives the order a subject.
            var canOrder = S.connected && anyLoyalFollowerHere();
            dom.orderBtn.hidden = !canOrder;
            dom.orderBtn.classList.toggle("armed", canOrder && !!t);
            dom.orderBtn.setAttribute("aria-label",
                (t ? "Order followers to attack " + t.desc : "Order followers to attack (set a ⚔ target)") + " (Alt+O)");
        }
        var kids = [el("button", {
            type: "button", class: "atk-tgt" + (t ? " hostile" : ""),
            "data-act": "cycle-target",
            "aria-label": (t ? "Target: " + t.desc : "No target") + " — cycle (Alt+T)",
            text: t ? "⚔ " + t.desc : "⌖ no target"
        })];
        if (t) kids.push(el("button", {
            type: "button", class: "atk-x", "data-act": "clear-target",
            "aria-label": "Clear target", text: "✕"
        }));
        fill(dom.attackChip, kids);
        if (pulse) flashSlot(dom.attackChip.firstChild);
        // The ✚ control exists only when there is someone to aim at; alone,
        // a defensive ability can only ever mean yourself.
        var f = S.tgtFriendly;
        dom.friendBtn.hidden = !S.connected || !(f || friendTargets().length);
        dom.friendBtn.classList.toggle("friendly", !!f);
        dom.friendBtn.setAttribute("aria-label",
            (f ? "Beneficial target: " + f.desc : "Beneficial abilities go to yourself") + " — cycle (Alt+G)");
        fill(dom.friendBtn, [el("span", { class: "atk-fg", "aria-hidden": "true", text: "✚" }),
                             el("span", { class: "atk-fn", text: f ? f.desc : "self" })]);
        if (pulseFriend) flashSlot(dom.friendBtn);
        if (tipAnchor && dom.attack.contains(tipAnchor)) hideTip();
    }
    // Structured tips for the cluster (tipDataFor routes here): each control
    // names its hotkey and previews the exact command it will send.
    function attackTipData(act) {
        var t = S.tgtHostile;
        if (act === "attack") {
            return t ? { name: "Attack " + t.desc, key: "Alt+A", sub: "kill " + t.handle }
                     : { name: "Assist", key: "Alt+A", sub: "join your group's fight — no ⚔ target" };
        }
        if (act === "cycle-target") {
            var n = ordinaryTargets().length + guardedTargets().length;
            return { name: t ? t.desc : "No ⚔ target", key: "Alt+T",
                     sub: n ? "cycle " + n + " target" + (n === 1 ? "" : "s") + " · Tab on empty input"
                            : "nothing attackable here" };
        }
        if (act === "order-followers") {
            var o = t ? occByHandle(t.handle) : null;
            return t ? { name: "Order followers → " + t.desc, key: "Alt+O",
                         sub: o ? "order followers kill " + firstWord(o.keyword) : "order followers kill" }
                     : { name: "Order followers attack", key: "Alt+O", sub: "set a ⚔ target first" };
        }
        if (act === "cycle-friend") {
            var f = S.tgtFriendly, fn = friendTargets().length;
            return { name: f ? "✚ " + f.desc : "No ✚ target", key: "Alt+G",
                     sub: f ? "heals and buffs go to " + f.desc + " · tap for the next group member"
                            : "heals and buffs go to you · tap to aim at " + (fn === 1 ? "your group member" : "the tank") };
        }
        return { name: "Clear target" };
    }

    // ------------------------------------------------------------------
    // Tooltip convention (.hud-tip)
    // ------------------------------------------------------------------
    // The HUD's one hover/focus tooltip. Deliberately terse — a title line, an
    // optional right-aligned key chip (the hotkey), and at most one status line.
    // Any element opts in with `data-tip="text"`; the action bar supplies richer
    // structured tips. Hover/focus only: coarse pointers never see it (they use
    // the long-press menu), so nothing load-bearing lives here.
    var tipAnchor = null, tipTimer = null;
    var mqHover = window.matchMedia ? window.matchMedia("(hover: hover)") : { matches: true };
    // The structured tip for a skill slot: name + "Alt+N" chip + one status line.
    function skillTipData(s, keyLabel) {
        var blk = abilityBlock(s);
        var bits = [];
        if (s.type) bits.push(s.type);
        if (s.percent != null) bits.push(s.percent + "%");
        var warn = blk ? (blk.cd > 0 ? blk.cd + "s" : blk.reason) : "";
        return { name: s.name, key: keyLabel ? "Alt+" + keyLabel : "", sub: bits.join(" · "), warn: warn };
    }
    function showTip(anchor, d) {
        if (!dom.tip || !d) return;
        var row = el("div", { class: "tip-row" }, [el("span", { class: "tip-name", text: d.name })]);
        if (d.key) row.appendChild(el("span", { class: "tip-key", text: d.key }));
        var kids = [row];
        if (d.sub || d.warn) {
            var sub = el("div", { class: "tip-sub" });
            if (d.sub) sub.appendChild(el("span", { text: d.sub }));
            if (d.warn) sub.appendChild(el("span", { class: "tip-warn", text: (d.sub ? " · " : "") + d.warn }));
            kids.push(sub);
        }
        fill(dom.tip, kids);
        dom.tip.hidden = false;
        tipAnchor = anchor;
        positionTip(anchor);
    }
    function hideTip() {
        clearTimeout(tipTimer); tipTimer = null; tipAnchor = null;
        if (dom.tip) dom.tip.hidden = true;
    }
    function positionTip(anchor) {
        var m = dom.tip;
        m.style.left = "0px"; m.style.top = "0px";
        var r = anchor.getBoundingClientRect();
        var mw = m.offsetWidth, mh = m.offsetHeight;
        var vw = window.innerWidth, vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
        var x = r.left + r.width / 2 - mw / 2;
        var y = r.top - mh - 6;                 // above by default
        if (y < 6) y = r.bottom + 6;            // flip below if it would clip the top
        m.style.left = Math.max(6, Math.min(x, vw - mw - 6)) + "px";
        m.style.top = Math.max(6, Math.min(y, vh - mh - 6)) + "px";
    }
    // Resolve the tip payload for a hovered/focused element (or null).
    function tipDataFor(t) {
        var ab = t.closest && t.closest(".skill[data-ability]");
        if (ab) {
            var s = skillById(ab.getAttribute("data-ability"));
            return s ? skillTipData(s, ab.getAttribute("data-key")) : null;
        }
        var atk = t.closest && dom.attack && t.closest("#hud-attack [data-act]");
        if (atk) return attackTipData(atk.getAttribute("data-act"));
        if (t.getAttribute && t.getAttribute("data-tip")) return { name: t.getAttribute("data-tip") };
        return null;
    }
    function wireTooltips() {
        if (!dom.app) return;
        var SEL = ".skill[data-ability],#hud-attack [data-act],[data-tip]";
        dom.app.addEventListener("mouseover", function (e) {
            if (!mqHover.matches) return;
            var t = e.target.closest(SEL);
            if (!t || !dom.app.contains(t)) return;
            var d = tipDataFor(t);
            if (!d) return;
            clearTimeout(tipTimer);
            tipTimer = setTimeout(function () { showTip(t, d); }, 320);   // small hover delay
        });
        dom.app.addEventListener("mouseout", function (e) {
            var t = e.target.closest(SEL);
            if (!t) return;
            if (e.relatedTarget && t.contains(e.relatedTarget)) return;   // moving within the same target
            hideTip();
        });
        // Keyboard focus reveals the tip immediately (hotkey discovery).
        dom.app.addEventListener("focusin", function (e) {
            var t = e.target.closest && e.target.closest(SEL);
            if (!t) return;
            var d = tipDataFor(t);
            if (d) showTip(t, d);
        });
        dom.app.addEventListener("focusout", hideTip);
        // A moving/rerendering anchor must not leave a stale tip floating.
        if (dom.hotbar) dom.hotbar.addEventListener("scroll", hideTip, { passive: true });
    }

    // Desktop drag-to-reorder within the bar (custom mode). Dropping A onto B
    // swaps them — the WoW gesture. Touch reorders via the "Move ◄/►" menu items.
    var dragFromSlot = null;
    function wireHotbarDrag() {
        if (!dom.hotbar) return;
        dom.hotbar.addEventListener("dragstart", function (e) {
            if (barLocked) { e.preventDefault(); return; }   // locked: no dragging
            var b = e.target.closest(".skill[data-slot]");
            if (!b || b.classList.contains("skill--empty")) { e.preventDefault(); return; }
            dragFromSlot = Number(b.getAttribute("data-slot"));
            e.dataTransfer.effectAllowed = "move";
            try { e.dataTransfer.setData("text/plain", "slot:" + dragFromSlot); } catch (x) {}
            b.classList.add("dragging");
        });
        dom.hotbar.addEventListener("dragend", function () {
            dragFromSlot = null;
            var els = dom.hotbar.querySelectorAll(".dragging,.drop-target");
            for (var i = 0; i < els.length; i++) els[i].classList.remove("dragging", "drop-target");
        });
        dom.hotbar.addEventListener("dragover", function (e) {
            var b = e.target.closest(".skill[data-slot]");
            if (!b || dragFromSlot == null) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            b.classList.add("drop-target");
        });
        dom.hotbar.addEventListener("dragleave", function (e) {
            var b = e.target.closest(".skill[data-slot]");
            if (b) b.classList.remove("drop-target");
        });
        dom.hotbar.addEventListener("drop", function (e) {
            var b = e.target.closest(".skill[data-slot]");
            if (!b || dragFromSlot == null) return;
            e.preventDefault();
            var to = Number(b.getAttribute("data-slot"));
            if (slots[dragFromSlot] != null && to !== dragFromSlot) swapSlots(dragFromSlot, to);
            dragFromSlot = null;
        });
    }

    // Global hotkeys: Alt/Ctrl + 1..0 fire the visible bar's slots; Alt+` pages;
    // Alt+T cycles the ⚔ target (Shift reverses), Alt+A attacks/assists, and
    // Alt+O orders loyal followers to attack the ⚔ target (summoner reflex).
    // Browsers reserve Ctrl+digit for tab-switching and web content usually can't
    // veto that, so Alt+digit is the reliable path (works in Chrome/Chromium/
    // Safari; Firefox reserves Alt+digit too). Ctrl is offered as a bonus that
    // comes fully alive when the HUD runs installed/fullscreen (no tab strip).
    // Alt+letter is the "act" family (Ctrl+letter opens overlays); Ctrl+T could
    // never work anyway — the browser owns it.
    //
    // Every key claimed below must also be listed in keyHelp() — that registry
    // is the only place a player can discover it (Settings ▸ Keys & commands,
    // and /help).
    function wireHotkeys() {
        document.addEventListener("keydown", function (e) {
            // Esc closes the open overlay window before anything else claims
            // it. This listener registers before the page's Esc handler
            // (IsharHUD.init runs first in connect.html), so stop the event
            // here or the same press would also close the page's search /
            // settings / history popovers behind the overlay.
            if (e.key === "Escape" && overlayName) {
                e.stopImmediatePropagation();
                setOverlay(null);
                return;
            }
            // Overlay hotkeys: Ctrl+<key> toggles a micro-menu app (e.g.
            // Ctrl+P → Professions). Strict single-modifier, and swallowed
            // only when the app is actually available, so browser defaults
            // survive everywhere else.
            var ctrlOnly = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
            if (ctrlOnly && /^[a-z,]$/.test(String(e.key || "").toLowerCase())) {
                var letter = String(e.key).toLowerCase();
                for (var oi = 0; oi < OVERLAYS.length; oi++) {
                    var ov = OVERLAYS[oi];
                    if (ov.hotkey === letter && overlayAvailable(ov.key)) {
                        e.preventDefault();
                        toggleOverlay(ov.key);
                        return;
                    }
                }
            }
            if (!hudOn || !S.connected) return;
            // The admin profile has no bar or attack cluster; everything
            // below is their combos, and hidden UI must not fire.
            if (adminLevel() >= 21) return;
            // Combat keys — Alt+letter (the "act" modifier, like the bar's
            // Alt+digit). By e.code, not e.key: macOS Alt+letter yields
            // composed characters ("†"), Shift changes case.
            var altCombo = e.altKey && !e.ctrlKey && !e.metaKey;
            if (altCombo && e.code === "KeyT") {
                if (cycleTarget(e.shiftKey ? -1 : 1)) e.preventDefault();
                return;
            }
            if (altCombo && e.code === "KeyG") {
                if (cycleFriend(e.shiftKey ? -1 : 1)) e.preventDefault();
                return;
            }
            if (altCombo && !e.shiftKey && e.code === "KeyA") {
                if (fireAttack()) e.preventDefault();
                return;
            }
            if (altCombo && !e.shiftKey && e.code === "KeyO") {
                if (orderFollowersAttack()) e.preventDefault();
                return;
            }
            if (e.key === "`" && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
                if (usedPages() > 1) { e.preventDefault(); flipHotbarPage(); }
                return;
            }
            var m = e.code && /^(Digit|Numpad)([0-9])$/.exec(e.code);
            var digit = m ? m[2] : (/^[0-9]$/.test(e.key) ? e.key : null);
            if (digit == null) return;
            var alt = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
            var ctrl = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey;
            if (!alt && !ctrl) return;
            var n = digit === "0" ? 9 : (Number(digit) - 1);   // 1..9 -> 0..8, 0 -> 9 (slot 10)
            if (fireSlot(n)) e.preventDefault();   // only swallow the combo when a slot actually fired
        });
    }

    // The HUD's half of the Keys & commands reference; connect.html renders it
    // into the panel and prints it for /help. The overlay rows are generated
    // from OVERLAYS, so an app's hotkey can never drift from its documentation.
    // A group's `hud: true` marks it dead while the interface is hidden.
    function keyHelp() {
        var groups = [
            {
                title: "Action bar & combat", hud: true,
                rows: [
                    { keys: ["Alt+1…0"], desc: "Fire action-bar slots 1–10 (skills, spells, consumables)" },
                    { keys: ["Ctrl+1…0"], desc: "Same, once the client runs installed or fullscreen — tabbed browsers keep Ctrl+digit for themselves" },
                    { keys: ["Alt+`"], desc: "Flip to the other action-bar page" },
                    { keys: ["Alt+T", "Shift+Alt+T"], desc: "Cycle the ⚔ target forward / backward (Tab on an empty input does the same)" },
                    { keys: ["Alt+G", "Shift+Alt+G"], desc: "Cycle the ✚ target through your group in the room, tank first — heals and buffs go to it (the ✚ chip on touch)" },
                    { keys: ["Alt+A"], desc: "Attack the ⚔ target — with none set, assist your group's fight" },
                    { keys: ["Alt+O"], desc: "Order loyal followers to attack the ⚔ target" }
                ],
                notes: [
                    "A combo only reaches the game when it has something to do: an empty slot, no target, or no follower leaves the browser default alone.",
                    "Every one of these has a tile or chip beside the bar — the phone path. Offensive skills and spells auto-aim at the ⚔ target.",
                    "On touch, hold a slot for its menu: other targets in the room (or group members, for a heal) lead it — slide onto one and release, or lift and tap.",
                    "Fill the bar with ☆ from Abilities (skills) and Bags (consumables); tap the lock to rearrange slots by tap or drag."
                ]
            },
            {
                title: "Overlay apps", hud: true,
                // Staff overlays are invisible in the reference below the
                // admin tier — no advertising surfaces mortals can't open.
                rows: OVERLAYS.filter(function (o) {
                    return !o.admin || adminLevel() >= 21;
                }).map(function (o) {
                    return { keys: ["Ctrl+" + o.hotkey.toUpperCase()], desc: o.title };
                }),
                notes: [
                    "An app's key opens it only once its feed has data — until then the browser default (Ctrl+S, Ctrl+P…) stands.",
                    "Esc, the ✕, the launcher chip, or the same key again closes the open window."
                ]
            }
        ];
        // The admin profile has no bar/combat chrome; don't document dead keys.
        if (adminLevel() >= 21) {
            groups = groups.filter(function (g) { return g.title !== "Action bar & combat"; });
        }
        return groups;
    }

    // The full, scroll-bounded Abilities browser: search + type filter +
    // usable-only, so hundreds of skills never grow the layout.
    function renderAbilities() {
        var all = S.skills || [];
        // Preserve the search box's focus + caret across the rebuild (this
        // runs on every keystroke, and on cooldown/skill feeds).
        var hadFocus = document.activeElement && document.activeElement.id === "ab-search";
        var caret = hadFocus ? document.activeElement.selectionStart : null;
        // Preserve scroll position — this rebuilds on every cooldown/skill feed
        // while the tab is open, and would otherwise snap a 400-row list to top.
        var prevScroll = dom.abilities.querySelector(".ab-scroll");
        var savedTop = prevScroll ? prevScroll.scrollTop : 0;
        var kids = [];
        // Controls row.
        var search = el("input", {
            type: "text", class: "ab-search", id: "ab-search",
            placeholder: "Filter abilities…", autocomplete: "off", spellcheck: "false", value: abilityFilter.q
        });
        search.addEventListener("input", function () { abilityFilter.q = search.value; renderAbilities(); persistAbilityFilter(); });
        kids.push(el("div", { class: "ab-controls" }, [search]));

        var typeChips = el("div", { class: "ab-chips" });
        var counts = { all: 0, bar: 0, spell: 0, skill: 0, craft: 0 };
        all.forEach(function (s) {
            counts.all++;
            if (onBar(slotKeyOf(s))) counts.bar++;
            if (s.type === "spell") counts.spell++;
            else if (s.type === "skill") counts.skill++;
            else if (s.type === "craft" || s.type === "enchant") counts.craft++;
        });
        // "All" and "★ Bar" always show (Bar invites pinning even at 0); the
        // type chips appear only when they have members.
        [["all", "All"], ["bar", "★"], ["spell", "Spells"], ["skill", "Skills"], ["craft", "Crafts"]].forEach(function (tc) {
            if (tc[0] !== "all" && tc[0] !== "bar" && !counts[tc[0]]) return;
            typeChips.appendChild(el("button", {
                type: "button", class: "ab-chip" + (tc[0] === "bar" ? " ab-fav" : "") + (abilityFilter.type === tc[0] ? " on" : ""),
                "data-abtype": tc[0], text: tc[1] + " " + counts[tc[0]]
            }));
        });
        typeChips.appendChild(el("button", {
            type: "button", class: "ab-chip ab-usable" + (abilityFilter.usableOnly ? " on" : ""),
            "data-abusable": "1", text: "✓ Usable"
        }));
        kids.push(typeChips);

        // Filtered list.
        var q = abilityFilter.q.trim().toLowerCase();
        var rows = all.filter(function (s) {
            if (abilityFilter.type === "bar" && !onBar(slotKeyOf(s))) return false;
            if (abilityFilter.type === "spell" && s.type !== "spell") return false;
            if (abilityFilter.type === "skill" && s.type !== "skill") return false;
            if (abilityFilter.type === "craft" && s.type !== "craft" && s.type !== "enchant") return false;
            if (q && String(s.name).toLowerCase().indexOf(q) === -1) return false;
            if (abilityFilter.usableOnly && abilityBlock(s)) return false;
            return true;
        });
        // Usable first, then alpha.
        rows.sort(function (a, b) {
            var ba = abilityBlock(a) ? 1 : 0, bb = abilityBlock(b) ? 1 : 0;
            if (ba !== bb) return ba - bb;
            return String(a.name).localeCompare(String(b.name));
        });

        var scroller = el("div", { class: "ab-scroll" });
        if (!rows.length) {
            var emptyMsg = !all.length ? "—"
                : abilityFilter.type === "bar" ? "No skills on your bar yet — tap ☆ to pin one, then fire it with Alt+1…0."
                : "No abilities match.";
            scroller.appendChild(el("div", { class: "panel-empty", text: emptyMsg }));
        } else {
            var ul = el("ul", { class: "ab-list" });
            rows.forEach(function (s) {
                var passive = !abilityUsable(s);   // passive / craft / enchant
                var blk = passive ? null : abilityBlock(s);
                var pinned = onBar(slotKeyOf(s));
                var right = [];
                if (blk) right.push(el("span", { class: "ab-block", text: blk.cd > 0 ? blk.cd + "s" : blk.reason }));
                if (passive) right.push(el("span", { class: "ab-type", text: s.type }));
                right.push(el("span", { class: "ab-pct", text: s.percent + "%" }));
                right.push(el("button", { type: "button", class: "ab-star" + (pinned ? " on" : ""), "data-bar": nameOf(s.name), "aria-label": pinned ? "Remove from action bar" : "Add to action bar", title: pinned ? "Remove from action bar" : "Add to action bar", text: pinned ? "★" : "☆" }));
                right.push(el("button", { type: "button", class: "row-more", "aria-label": "More actions", text: "⋯" }));
                ul.appendChild(el("li", {
                    class: "ab-row " + catClass(s) + (blk ? " off" : "") + (passive ? " ab-passive" : ""),
                    "data-ability": s.id, "data-menu": "ability",
                    title: passive ? s.name + " — " + s.type + " (not usable)" : castHint(s)
                }, [
                    iconSvg(iconName(s), "gi ab-icon"),
                    el("span", { class: "ab-name", text: s.name }),
                    el("span", { class: "ab-right" }, right)
                ]));
            });
            scroller.appendChild(ul);
        }
        kids.push(scroller);
        fill(dom.abilities, kids);
        scroller.scrollTop = savedTop;
        if (hadFocus) {
            var again = document.getElementById("ab-search");
            if (again) { again.focus(); if (caret != null) again.setSelectionRange(caret, caret); }
        }
    }
    function castHint(s) {
        var tt = s.type === "spell" ? "cast" : "use";
        var arrow = "";
        if (s.target_type === "offensive") arrow = S.tgtHostile ? " → " + S.tgtHostile.desc : " (set a ⚔ target)";
        else if (s.target_type === "defensive") arrow = S.tgtFriendly ? " → " + S.tgtFriendly.desc : " (set a ✚ target)";
        return tt + " " + s.name + arrow;
    }
    function persistAbilityFilter() {
        try { localStorage.setItem("ishar.abilityFilter", JSON.stringify({ type: abilityFilter.type, usableOnly: abilityFilter.usableOnly })); } catch (e) {}
    }
    // Set (or clear) a per-skill icon override, then repaint.
    function setIcon(name, iconOrNull) {
        var k = nameOf(name).toLowerCase();
        if (iconOrNull) iconOverrides[k] = iconOrNull; else delete iconOverrides[k];
        saveMap("ishar.icons", iconOverrides);
        renderHotbar(); renderAbilities();
    }

    // ------------------------------------------------------------------
    // Overlay apps: micro-menu buttons → #hud-overlay window (desktop) or
    // the bottom sheet (phones). One overlay at a time; Esc, outside-click,
    // the ✕, the hotkey, or the button all dismiss. Registry: OVERLAYS.
    // ------------------------------------------------------------------
    function overlayByKey(key) {
        for (var i = 0; i < OVERLAYS.length; i++) {
            if (OVERLAYS[i].key === key) return OVERLAYS[i];
        }
        return null;
    }
    function setOverlay(name) {
        var prev = overlayName;
        var hadFocus = dom.overlay && dom.overlay.contains(document.activeElement);
        var ov = name ? overlayByKey(name) : null;
        overlayName = ov ? ov.key : null;
        overlayClosed(prev, overlayName);
        OVERLAYS.forEach(function (o) {
            var p = document.getElementById("panel-" + o.key);
            if (p) p.classList.toggle("overlay-active", o.key === overlayName);
            var b = dom.micro && dom.micro.querySelector('button[data-overlay="' + o.key + '"]');
            if (b) b.setAttribute("aria-pressed", o.key === overlayName ? "true" : "false");
        });
        if (dom.overlay) {
            dom.overlay.hidden = !ov;
            // Lets CSS size the window per app (the map wants more room).
            dom.overlay.setAttribute("data-app", ov ? ov.key : "");
        }
        if (dom.overlayTitle) dom.overlayTitle.textContent = ov ? ov.title : "";
        if (ov) {
            ov.render();
            markOverlayUnread(ov.key, false);
            // Dialog semantics: move focus into the window (tabindex="-1") so
            // keyboard/SR users land where the content is, not behind it.
            if (dom.overlay && dom.overlay.focus) dom.overlay.focus();
        } else if (prev && hadFocus) {
            // Closing with focus inside: hand it back to the launcher.
            var lb = dom.micro && dom.micro.querySelector('button[data-overlay="' + prev + '"]');
            if (lb && !lb.hidden) lb.focus();
        }
    }
    function overlayClosed(prev, next) {
        var was = prev && prev !== next ? overlayByKey(prev) : null;
        if (was && was.reset) was.reset();
    }
    function toggleOverlay(key) {
        if (mqMobile.matches) { setSheet(sheetName === key ? null : key); return; }
        setOverlay(overlayName === key ? null : key);
    }
    // Overlay apps live behind the HUD, except one flagged `always`.
    function overlayAvailable(key) {
        var ov = overlayByKey(key);
        return !!ov && (hudOn || !!ov.always) && (!ov.available || ov.available());
    }
    function overlayVisible(key) {
        if (!overlayAvailable(key)) return false;
        return mqMobile.matches ? sheetName === key : overlayName === key;
    }
    // Dot badge on the app's launchers (micro button + dock button): the feed
    // changed while its window was closed. Same idiom as the chat unread dot.
    var unreadApps = {};
    function markOverlayUnread(key, on) {
        if (on) unreadApps[key] = true; else delete unreadApps[key];
        ['#hud-micro button[data-overlay="' + key + '"]',
         '#connect-app button[data-panel="' + key + '"]'].forEach(function (sel) {
            var b = document.querySelector(sel);
            if (b) b.classList.toggle("unread", !!on);
        });
        markMoreTab();
    }
    // Apps without a dock tab of their own surface their dot on More.
    function inDock(key) { return !!(dom.dock && dom.dock.querySelector('button[data-panel="' + key + '"]')); }
    function markMoreTab() {
        var b = dom.dock && dom.dock.querySelector('button[data-panel="more"]');
        if (!b) return;
        b.classList.toggle("unread", Object.keys(unreadApps).some(function (k) { return !inDock(k); }));
        b.classList.toggle("alarm", trackedAlarm);
    }
    // The phone launcher grid behind the dock's More tab: Tracked Spells plus
    // every overlay app that currently has something to show.
    var OVERLAY_ICONS = {
        train: "person-up", abilities: "stars", who: "people", professions: "tools",
        map: "map", quests: "journal-bookmark", season: "trophy", achievements: "award",
        settings: "gear", zones: "globe2", admin: "sliders", inspect: "search"
    };
    function renderMore() {
        if (!dom.more) return;
        function tile(key, title, icon, cls) {
            return el("button", { type: "button", class: "more-tile" + (cls || ""), "data-panel": key },
                [biSvg(icon), el("span", { text: title })]);
        }
        var tiles = [tile("tracked", "Tracked spells", "hourglass-split", trackedAlarm ? " alarm" : "")];
        OVERLAYS.forEach(function (o) {
            if (inDock(o.key) || (o.available && !o.available())) return;
            tiles.push(tile(o.key, o.title, OVERLAY_ICONS[o.key] || "window", unreadApps[o.key] ? " unread" : ""));
        });
        fill(dom.more, el("div", { class: "more-grid" }, tiles));
    }
    // Availability gate: an app with nothing to show hides its launchers
    // entirely (a character with no professions never sees the button).
    function updateMicro() {
        OVERLAYS.forEach(function (o) {
            var avail = !o.available || o.available();
            var b = dom.micro && dom.micro.querySelector('button[data-overlay="' + o.key + '"]');
            if (b) b.hidden = !avail;
            var d = dom.dock && dom.dock.querySelector('button[data-panel="' + o.key + '"]');
            if (d) d.hidden = !avail;
            if (!avail) {
                if (overlayName === o.key) setOverlay(null);
                if (sheetName === o.key) setSheet(null);
                markOverlayUnread(o.key, false);
            }
        });
        renderMore();
    }

    // ------------------------------------------------------------------
    // Professions (Char.Professions + Char.Craft) — the first overlay app.
    // Standing rows (rank/tier/recipes) plus a live craft/harvest cast bar.
    // ------------------------------------------------------------------
    var lastProfessionsBody = null;
    function applyProfessions(data) {
        var list = (data && data.professions) || [];
        var body = "";
        try { body = JSON.stringify(list); } catch (e) {}
        // Badge only on a *change* after the first snapshot — the login burst
        // shouldn't light the dot.
        var changed = lastProfessionsBody !== null && body !== lastProfessionsBody;
        lastProfessionsBody = body;
        S.professions = list;
        updateMicro();
        renderProfessions();
        if (changed && !overlayVisible("professions")) markOverlayUnread("professions", true);
    }
    function applyCraft(data) {
        if (data && data.active) {
            S.craft = {
                kind: data.kind === "harvest" ? "harvest" : "craft",
                name: String(data.name || ""),
                quantity: Number(data.quantity) || 1,
                chain: Number(data.chain_remaining) || 0,
                // Like cooldowns: store the expiry and tick locally between feeds.
                expiry: now() + (Number(data.remaining) || 0),
                total: Math.max(1, Number(data.duration) || Number(data.remaining) || 1)
            };
        } else {
            S.craft = null;
        }
        updateMicro();   // craft state feeds the availability gate too
        renderProfessions();
        tickCraft();
    }
    // Per-second updates that must not rebuild the panel: the micro button's
    // progress strip and the open panel's cast-bar numbers.
    function tickCraft() {
        var c = S.craft;
        var rem = c ? Math.max(0, c.expiry - now()) : 0;
        var pctW = c ? Math.max(0, Math.min(100, (1 - rem / c.total) * 100)) + "%" : "0%";
        var b = dom.micro && dom.micro.querySelector('button[data-overlay="professions"]');
        if (b) {
            var strip = b.querySelector(".micro-strip");
            if (strip) { strip.hidden = !c; if (c) strip.style.width = pctW; }
        }
        if (c && dom.professions) {
            var fillBar = dom.professions.querySelector(".craft-fill");
            if (fillBar) fillBar.style.width = pctW;
            var t = dom.professions.querySelector(".craft-time");
            if (t) t.textContent = fmtDur(rem);
        }
    }
    // Command builder: alchemy (and any future non-shortcut profession) routes
    // through `craft <profession> …`; enchanting/artificing have their own
    // verbs. `verb` and `name` come from the feed; sendCmd sanitizes.
    function profCmd(p, sub) {
        // First word only: the parser prefix-matches profession names, and a
        // multi-word name would spill its tail into the argument slot.
        var word = String(p.name || "").toLowerCase().split(/\s+/)[0];
        var base = (p.verb && p.verb !== "craft") ? p.verb : "craft " + word;
        return sub ? base + " " + sub : base;
    }
    // Shared profession difficulty buckets (docs/gmcp_feeds.md — part of the
    // GMCP contract; mirrors the game's recipe_skillup_tiers / harvest tiers).
    // delta = required_rank − your rank.
    function profTier(delta) {
        if (delta <= -4) return "trivial";
        if (delta <= -1) return "easy";
        if (delta <= 3) return "medium";
        if (delta <= 5) return "hard";
        return "blocked";
    }
    function professionById(id) {
        var list = S.professions || [];
        for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].id === id) return list[i];
        }
        return null;
    }
    // The player's Enchanting standing (identified by its command verb), or
    // null — gates the disenchant context-menu entry.
    function enchanterStanding() {
        var list = S.professions || [];
        for (var i = 0; i < list.length; i++) {
            if (list[i] && list[i].verb === "enchant") return list[i];
        }
        return null;
    }
    // Carried vnum→count map for the craftable-now join: inventory items,
    // pouch components, open container contents, and worn gear — the same
    // scope as the game's portable-component check. Entries without a vnum
    // simply don't count (the game re-validates anyway).
    function inventoryVnumCounts() {
        var counts = {};
        function add(list) {
            (list || []).forEach(function (it) {
                if (!it) return;
                if (it.vnum != null) counts[it.vnum] = (counts[it.vnum] || 0) + (Number(it.count) || 1);
                if (it.contents && !it.closed) add(it.contents);
            });
        }
        if (S.inventory) { add(S.inventory.items); add(S.inventory.components); }
        add(S.equipment);
        return counts;
    }
    // How many of a recipe the carried components allow, mirroring the game's
    // recipe_available_count: min over item + treasure components of
    // floor(have / need). Location components are display-only (the in-game
    // `available` filter skips them too — "what could I craft if I traveled
    // there"). Returns Infinity when nothing material bounds it (craftable,
    // but not limited by mats — e.g. a location-only or component-free recipe).
    function recipeCraftCount(r, counts, treasure) {
        var comps = (r && r.components) || [];
        var min = Infinity;
        for (var i = 0; i < comps.length; i++) {
            var comp = comps[i];
            if (!comp) continue;
            if (comp.kind === "item") {
                var need = Number(comp.count) || 1;
                if (need > 0) min = Math.min(min, Math.floor((counts[comp.vnum] || 0) / need));
            } else if (comp.kind === "treasure") {
                var amt = Number(comp.amount) || 0;
                if (amt > 0) min = Math.min(min, Math.floor(treasure / amt));
            }
        }
        return min;
    }
    // Craftable-now: the same portable-components join as the game's `available`
    // filter (≥ 1 of everything material; location requirements ignored).
    function recipeCraftable(r, counts, treasure) {
        return recipeCraftCount(r, counts, treasure) >= 1;
    }
    // One-line component summary for a recipe row's native tooltip.
    function recipeComponentsText(r) {
        return ((r && r.components) || []).map(function (comp) {
            if (!comp) return "";
            if (comp.kind === "item") return (Number(comp.count) || 1) + "× " + stripColor(comp.name || "component");
            if (comp.kind === "treasure") return comp.amount + " gold of treasure";
            if (comp.kind === "location") return "requires " + (comp.label || "a location");
            return "";
        }).filter(Boolean).join(" · ");
    }
    // Inventory items matching an enchant recipe's gear slot — the same join
    // the game performs (get_gear_type(item) == recipe->target_gear_type).
    // Enchant targets resolve from carried items only (the command is FINV).
    function enchantTargets(r) {
        var out = [];
        ((S.inventory && S.inventory.items) || []).forEach(function (it) {
            if (it && it.gear_type != null && it.gear_type === r.target_gear_type) out.push(it);
        });
        return out;
    }
    function dismissProfessionsWindow() {
        // Command output lands in the terminal — get the window out of the
        // way on every form factor.
        if (mqMobile.matches) { if (sheetName) setSheet(null); }
        else if (overlayName) setOverlay(null);
    }
    function profBtn(label, fn, cls) {
        return el("button", { type: "button", class: "prof-btn" + (cls ? " " + cls : ""), text: label, onclick: fn });
    }
    // Session-local recipe-browser UI state.
    var profOpen = {};       // profession id → recipe list unfolded
    var recipeOpen = {};     // recipe id → component/queue detail unfolded
    var catCollapsed = {};   // "pid:category" → section folded
    var recipeQty = {};      // recipe id → chosen craft quantity (queue stepper)
    var profSearch = {};     // profession id → recipe search string
    var profCat = {};        // profession id → selected category ("" = all)
    var profAvailOnly = false;   // global "craftable now" filter (persisted)
    try { profAvailOnly = localStorage.getItem("ishar.profAvailOnly") === "1"; } catch (e) {}
    function persistProfAvail() {
        try { localStorage.setItem("ishar.profAvailOnly", profAvailOnly ? "1" : "0"); } catch (e) {}
    }

    // Category display order. The game lists categories alphabetically; the web
    // browser reads them by paperdoll slot instead — head → feet, with the
    // held items (weapon, shield) in their worn position (below hands/gloves,
    // above the waist) rather than dangling at the end. Any unknown category
    // falls to a middle band (alpha); transmutation / general sink to the
    // bottom. Keeps Enchanting's gear-slot categories in paperdoll order
    // rather than the alphabetical Body → Feet → Head → Shield → …
    var CATEGORY_ORDER = [
        "head", "face", "eyes", "ears", "neck", "throat", "about",
        "shoulders", "back", "body", "torso", "chest",
        "arms", "wrist", "wrists", "hands", "gloves", "finger", "ring",
        "weapon", "shield",
        "waist", "belt", "legs", "feet"
    ];
    var CATEGORY_BOTTOM = { transmutation: 1, general: 2, miscellaneous: 3, misc: 3, other: 4 };
    function categoryRank(name) {
        var key = String(name || "").trim().toLowerCase();
        if (CATEGORY_BOTTOM[key]) return 900 + CATEGORY_BOTTOM[key];
        var i = CATEGORY_ORDER.indexOf(key);
        if (i >= 0) return 100 + i;
        return 500;   // unknown category — ordered alphabetically within its band
    }
    function sortRecipes(list) {
        return list.slice().sort(function (a, b) {
            var ra = categoryRank(a.category), rb = categoryRank(b.category);
            if (ra !== rb) return ra - rb;
            var ca = String(a.category || "").toLowerCase(), cb = String(b.category || "").toLowerCase();
            if (ca !== cb) return ca < cb ? -1 : 1;   // separate same-band categories alpha
            return (Number(a.min_rank) || 0) - (Number(b.min_rank) || 0);
        });
    }

    // The tappable component breakdown under a recipe row — the touch path
    // to "what am I missing?" (the hover title is desktop convenience only).
    function recipeCompsBlock(r, counts, treasure) {
        var block = el("div", { class: "recipe-comps" });
        ((r && r.components) || []).forEach(function (comp) {
            if (!comp) return;
            var ok, text;
            if (comp.kind === "item") {
                var need = Number(comp.count) || 1;
                var have = counts[comp.vnum] || 0;
                ok = have >= need;
                text = need + "× " + stripColor(comp.name || "component") + " (have " + have + ")";
            } else if (comp.kind === "treasure") {
                var amt = Number(comp.amount) || 0;
                ok = treasure >= amt;
                text = amt + " gold of treasure (have " + treasure + ")";
            } else if (comp.kind === "location") {
                ok = null;   // display-only; never blocks craftable
                text = "requires " + (comp.label || "a location");
            } else {
                return;
            }
            block.appendChild(el("div", {
                class: "recipe-comp" + (ok === true ? " ok" : ok === false ? " missing" : " loc"),
                text: text
            }));
        });
        if (!block.firstChild) block.appendChild(el("div", { class: "recipe-comp loc", text: "No components required." }));
        return block;
    }

    // The batch-craft station for a targetless recipe (the game chains crafts
    // with `<verb> <recipe> <count>`, capped at 99). A keyboard-free stepper
    // plus an editable count and a Max shortcut = the components on hand. The
    // −/+/Max buttons and the field update in place (no re-render) so typing
    // stays smooth and focus never drops.
    function recipeQueue(p, r, count) {
        var craftable = count >= 1;
        var maxMake = (count === Infinity) ? 99 : Math.max(1, Math.min(99, count));
        var q = Math.max(1, Math.min(99, Math.floor(Number(recipeQty[r.id]) || 1)));
        recipeQty[r.id] = q;
        var num = el("input", {
            type: "text", inputmode: "numeric", class: "recipe-qty-num",
            value: String(q), "aria-label": "Quantity to craft"
        });
        var craftBtn = profBtn(q > 1 ? "Craft ×" + q : "Craft", function () {
            var n = Math.max(1, Math.min(99, Math.floor(Number(recipeQty[r.id]) || 1)));
            sendCmd(profCmd(p, nameOf(r.name) + (n > 1 ? " " + n : "")));
            dismissProfessionsWindow();
        }, "recipe-queue-craft" + (craftable ? "" : " off"));
        function setQ(v, writeField) {
            v = Math.max(1, Math.min(99, Math.floor(Number(v) || 1)));
            recipeQty[r.id] = v;
            if (writeField) num.value = String(v);
            craftBtn.textContent = v > 1 ? "Craft ×" + v : "Craft";
        }
        num.addEventListener("input", function () { setQ(num.value, false); });
        num.addEventListener("change", function () { num.value = String(recipeQty[r.id]); });
        num.addEventListener("blur", function () { num.value = String(recipeQty[r.id]); });
        return el("div", { class: "recipe-queue" }, [
            el("span", { class: "recipe-queue-label", text: "Make" }),
            profBtn("−", function () { setQ(recipeQty[r.id] - 1, true); }, "recipe-qty-btn"),
            num,
            profBtn("+", function () { setQ(recipeQty[r.id] + 1, true); }, "recipe-qty-btn"),
            profBtn("Max", function () { setQ(maxMake, true); }, "recipe-qty-max"),
            craftBtn
        ]);
    }

    // What an enchant recipe *does* — the stat outcome the in-game `info`
    // Effects block shows (Char.Recipes `effects`, pre-formatted server-side).
    // Enchant recipes only; other professions convey outcome via the crafted
    // item. Returns null when there's nothing to show.
    function recipeEffectsBlock(r) {
        var lines = ((r && r.effects) || []).map(stripColor).filter(Boolean);
        if (!lines.length) return null;
        var block = el("div", { class: "recipe-effects" }, [
            el("div", { class: "recipe-effects-label", text: "Effects" })
        ]);
        lines.forEach(function (text) {
            block.appendChild(el("div", { class: "recipe-effect", text: text }));
        });
        return block;
    }

    // What a targetless craft (alchemy/artificing) recipe produces — the item,
    // its type/quantity/level, and a short "what it does" list (Char.Recipes
    // `result`, game-formatted). Enchants act on existing gear and carry none.
    function recipeResultBlock(r) {
        var res = r && r.result;
        if (!res) return null;
        var meta = [];
        if (res.type) meta.push(stripColor(res.type));
        var qty = Number(res.qty) || 1;
        var qtyMax = Number(res.qty_max) || 0;
        meta.push("×" + qty + (qtyMax > qty ? "–" + qtyMax : ""));
        if (res.level) meta.push("lvl " + res.level);
        if (res.bind_on_craft) meta.push("binds");
        var block = el("div", { class: "recipe-result" }, [
            el("div", { class: "recipe-result-label", text: "Makes" }),
            el("div", { class: "recipe-result-name", text: stripColor(res.name || "an item") }),
            el("div", { class: "recipe-result-meta", text: meta.join(" · ") })
        ]);
        ((res.props) || []).map(stripColor).filter(Boolean).forEach(function (text) {
            block.appendChild(el("div", { class: "recipe-result-prop", text: text }));
        });
        return block;
    }

    function recipeRow(p, r, counts, treasure) {
        var rank = Number(p.rank) || 0;
        var tier = profTier((Number(r.min_rank) || 1) - rank);
        var count = recipeCraftCount(r, counts, treasure);
        var craftable = count >= 1;
        var targeted = r.target_gear_type != null;
        var isOpen = !!recipeOpen[r.id];
        // Craftable-count badge (#8) — distinct from the rank: a green ×N (how
        // many the components allow) or ✓ (ready, mats-unbounded / targeted),
        // or a red "Missing". Replaces the old bare ✓.
        var availBadge;
        if (!craftable) {
            availBadge = el("span", { class: "tag recipe-avail missing", title: "Missing components", text: "Missing" });
        } else if (targeted || count === Infinity) {
            availBadge = el("span", { class: "tag recipe-avail ok", title: "Components ready", text: "✓" });
        } else {
            availBadge = el("span", { class: "tag recipe-avail ok", title: "You can make " + count + " with your components", text: "×" + count });
        }
        // Inline action. Enchants keep their item picker (single target, no
        // chaining). Targetless crafts get a quick Craft-one here; the batch
        // queue lives in the disclosed detail, so hide this button when open.
        var actions = [];
        if (targeted) {
            var targets = enchantTargets(r);
            actions.push(profBtn("Enchant…", function (e) {
                var opener = e && e.target && e.target.closest(".prof-btn");
                // Second tap on the opener toggles the picker closed.
                if (menuOpen && menuAnchorEl === opener) { closeMenu(); return; }
                var acts = targets.map(function (it) {
                    return {
                        label: stripColor(it.name || "item"),
                        fn: function () {
                            // `enchant <item> <recipe>` (fabricate likewise).
                            sendCmd(profCmd(p, targetOf(it.keywords || it.name) + " " + nameOf(r.name)));
                            dismissProfessionsWindow();
                        }
                    };
                });
                if (!acts.length) acts = [{ label: "No matching item carried", fn: function () {}, keep: true }];
                openMenu("Enchant · " + stripColor(r.name || ""), acts, opener);
            }, "menu-opener" + (targets.length ? "" : " off")));   // .menu-opener: exempt from outside-click dismissal
        } else if (!isOpen) {
            actions.push(profBtn("Craft", function () {
                sendCmd(profCmd(p, nameOf(r.name)));
                dismissProfessionsWindow();
            }, craftable ? "" : "off"));
        }
        var row = el("div", { class: "recipe-row", title: recipeComponentsText(r) || null }, [
            el("button", {
                type: "button", class: "recipe-toggle", "data-focus": "r" + r.id,
                "aria-expanded": isOpen ? "true" : "false",
                onclick: function () { closeMenu(); recipeOpen[r.id] = !recipeOpen[r.id]; renderProfessions(); }
            }, [
                el("span", { class: "recipe-name tier-" + tier, text: stripColor(r.name || "?") })
            ]),
            el("span", { class: "tag recipe-rank tier-" + tier, title: "Minimum rank " + (r.min_rank != null ? r.min_rank : "?"), text: (r.min_rank != null ? String(r.min_rank) : "?") }),
            availBadge,
            el("span", { class: "prof-actions" }, actions)
        ]);
        var wrap = el("div", { class: "recipe-item" }, [row]);
        if (isOpen) {
            var res = recipeResultBlock(r);
            if (res) wrap.appendChild(res);
            var fx = recipeEffectsBlock(r);
            if (fx) wrap.appendChild(fx);
            wrap.appendChild(recipeCompsBlock(r, counts, treasure));
            if (!targeted) wrap.appendChild(recipeQueue(p, r, count));
        }
        return wrap;
    }

    // The overlay/sheet body that scrolls the panel — saved/restored across
    // rebuilds so a filter/collapse/keystroke doesn't snap a long list to top.
    function profScrollParent() {
        var n = dom.professions && dom.professions.parentElement;
        while (n) {
            var oy = "";
            try { oy = getComputedStyle(n).overflowY; } catch (e) {}
            if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight + 1) return n;
            n = n.parentElement;
        }
        return null;
    }

    function renderProfessions() {
        if (!dom.professions) return;
        // Wholesale rebuilds run on every inventory delta while the overlay is
        // open (and on every search keystroke) — carry keyboard focus + caret
        // across (a11y: don't dump a keyboard/switch user to <body>), and hold
        // the scroll position.
        var focusKey = null, caretPos = null;
        var ae = document.activeElement;
        if (ae && dom.professions.contains(ae) && ae.getAttribute) {
            focusKey = ae.getAttribute("data-focus");
            if (ae.tagName === "INPUT" && ae.selectionStart != null) {
                try { caretPos = ae.selectionStart; } catch (e) {}
            }
        }
        var sc = profScrollParent();
        var savedTop = sc ? sc.scrollTop : 0;
        var kids = [];
        var c = S.craft;
        if (c) {
            var rem = Math.max(0, c.expiry - now());
            var pct = Math.max(0, Math.min(100, (1 - rem / c.total) * 100));
            var label = (c.kind === "harvest" ? "Harvesting" : "Crafting") + " — " + c.name
                + (c.quantity > 1 ? " ×" + c.quantity : "")
                + (c.chain > 0 ? " (+" + c.chain + " queued)" : "");
            kids.push(el("div", { class: "craft-activity" }, [
                el("div", { class: "craft-label", text: label }),
                el("div", { class: "craft-track" }, [
                    el("div", { class: "craft-fill", style: "width:" + pct + "%" }),
                    el("span", { class: "craft-time", text: fmtDur(rem) })
                ])
            ]));
        }
        var profs = S.professions || [];
        if (!profs.length && !c) {
            kids.push(el("div", { class: "prof-empty", text: "No professions yet. Seek out a profession master to learn one." }));
            fill(dom.professions, kids);
            return;
        }
        var counts = inventoryVnumCounts();
        var treasure = (S.inventory && Number(S.inventory.treasure)) || 0;
        profs.forEach(function (p) {
            var rank = Number(p.rank) || 0;
            var maxRank = Number(p.max_rank) || 0;
            var pct = maxRank > 0 ? Math.max(0, Math.min(100, (rank / maxRank) * 100)) : 100;
            var isOpen = !!profOpen[p.id];
            var recipes = (S.recipes || []).filter(function (r) { return r && r.profession_id === p.id; });
            var row = el("div", { class: "prof-row" }, [
                el("button", {
                    type: "button", class: "prof-head", "data-focus": "p" + p.id,
                    "aria-expanded": isOpen ? "true" : "false",
                    onclick: function () { closeMenu(); profOpen[p.id] = !profOpen[p.id]; renderProfessions(); }
                }, [
                    el("span", { class: "prof-caret", "aria-hidden": "true", text: isOpen ? "▾" : "▸" }),
                    el("span", { class: "prof-name", text: p.name || "?" }),
                    p.tier ? el("span", { class: "tag prof-tier", text: p.tier }) : null,
                    el("span", { class: "prof-rank", text: "Rank " + rank + (maxRank ? "/" + maxRank : "") })
                ]),
                el("div", { class: "prof-track", title: maxRank ? rank + " of " + maxRank + " ranks" : "Rank " + rank }, [
                    el("div", { class: "prof-fill", style: "width:" + pct + "%" })
                ]),
                el("div", { class: "prof-foot" }, [
                    el("span", { class: "prof-recipes", text: "Recipes " + (p.recipes_known != null ? p.recipes_known : "–") + "/" + (p.recipes_total != null ? p.recipes_total : "–") })
                ])
            ]);
            if (isOpen) {
                var pid = p.id;
                var sorted = sortRecipes(recipes);
                // The full ordered category set — the chip list, independent of
                // what the active search/filter currently shows.
                var catList = [];
                sorted.forEach(function (r) {
                    var cat = String(r.category || "General");
                    if (catList.indexOf(cat) === -1) catList.push(cat);
                });
                var searchVal = profSearch[pid] || "";
                var q = searchVal.trim().toLowerCase();
                var selCat = profCat[pid] || "";
                if (selCat && catList.indexOf(selCat) === -1) selCat = profCat[pid] = "";   // recipe forgotten → stale category

                // Controls: search + Available toggle + category chips. Only when
                // there's something to browse (a 0-recipe profession skips them).
                if (recipes.length) {
                    var searchInput = el("input", {
                        type: "text", class: "recipe-search", "data-focus": "search-" + pid,
                        placeholder: "Search recipes…", autocomplete: "off", spellcheck: "false",
                        value: searchVal, "aria-label": "Search recipes"
                    });
                    searchInput.addEventListener("input", function () { profSearch[pid] = searchInput.value; renderProfessions(); });
                    var chips = el("div", { class: "recipe-chips" });
                    chips.appendChild(el("button", {
                        type: "button", class: "recipe-chip avail" + (profAvailOnly ? " on" : ""),
                        "data-focus": "avail-" + pid,
                        onclick: function () { profAvailOnly = !profAvailOnly; persistProfAvail(); renderProfessions(); },
                        text: "✓ Available"
                    }));
                    var catChip = function (label, val) {
                        return el("button", {
                            type: "button", class: "recipe-chip" + (selCat === val ? " on" : ""),
                            onclick: function () { profCat[pid] = (selCat === val ? "" : val); renderProfessions(); },
                            text: label
                        });
                    };
                    chips.appendChild(catChip("All", ""));
                    catList.forEach(function (cat) { chips.appendChild(catChip(cat, cat)); });
                    row.appendChild(el("div", { class: "recipe-controls" }, [searchInput, chips]));
                }

                var shown = sorted.filter(function (r) {
                    if (q && stripColor(r.name || "").toLowerCase().indexOf(q) === -1) return false;
                    if (selCat && String(r.category || "General") !== selCat) return false;
                    if (profAvailOnly && !recipeCraftable(r, counts, treasure)) return false;
                    return true;
                });

                var listEl = el("div", { class: "recipe-list" });
                if (!recipes.length) {
                    listEl.appendChild(el("div", { class: "prof-empty", text: "No recipes known yet — trainers and discovery await." }));
                } else if (!shown.length) {
                    listEl.appendChild(el("div", { class: "prof-empty", text: "No recipes match." }));
                } else {
                    var byCat = {}, order = [];
                    shown.forEach(function (r) {
                        var cat = String(r.category || "General");
                        if (!byCat[cat]) { byCat[cat] = []; order.push(cat); }
                        byCat[cat].push(r);
                    });
                    order.forEach(function (cat) {
                        var key = pid + ":" + cat;
                        var collapsed = !!catCollapsed[key];
                        listEl.appendChild(el("button", {
                            type: "button", class: "recipe-cat" + (collapsed ? " collapsed" : ""),
                            "data-focus": "cat-" + pid + "-" + cat.replace(/[^a-z0-9]+/gi, "_"),
                            "aria-expanded": collapsed ? "false" : "true",
                            onclick: (function (k, was) { return function () { closeMenu(); catCollapsed[k] = !was; renderProfessions(); }; })(key, collapsed)
                        }, [
                            el("span", { class: "recipe-cat-caret", "aria-hidden": "true", text: collapsed ? "▸" : "▾" }),
                            el("span", { class: "recipe-cat-name", text: cat }),
                            el("span", { class: "recipe-cat-count", text: String(byCat[cat].length) })
                        ]));
                        if (!collapsed) byCat[cat].forEach(function (r) { listEl.appendChild(recipeRow(p, r, counts, treasure)); });
                    });
                }
                row.appendChild(listEl);
            }
            kids.push(row);
        });
        kids.push(el("div", { class: "prof-hint", text: "profession — overview & trainers · harvest <node> — gather" }));
        fill(dom.professions, kids);
        if (sc) sc.scrollTop = savedTop;
        if (focusKey && /^[a-z0-9_-]+$/i.test(focusKey)) {
            var refocus = dom.professions.querySelector('[data-focus="' + focusKey + '"]');
            if (refocus) {
                refocus.focus();
                if (caretPos != null && refocus.setSelectionRange) {
                    try { refocus.setSelectionRange(caretPos, caretPos); } catch (e) {}
                }
            }
        }
        tickCraft();
    }

    // ------------------------------------------------------------------
    // Quest Log (Char.Quests + Room.QuestMarkers + the web quest endpoints).
    // The data model mirrors the map's: GMCP carries per-player dynamic
    // state (status, step progress); the static catalog — descriptions,
    // step labels, reward names — is fetched once over HTTP and joined
    // client-side on quest id. Tracking (pin-to-top + the objectives
    // tracker over the terminal) is account state, so pins follow the
    // player between phone and desktop; guests fall back to localStorage.
    // ------------------------------------------------------------------
    var questCfg = { urls: null, csrf: "", authed: false };
    var questCatalog = null;          // id -> catalog entry, once fetched
    var questCatalogLoading = false;
    var questTracked = [];            // tracked quest ids, pin order
    var questTrackMax = 8;
    var lastQuestsBody = null;
    var questExpanded = {};           // id -> true (transient detail toggle)

    function catalogOf(id) { return (questCatalog && questCatalog[id]) || null; }
    function questActive(q) { return q.status === "In Progress" || q.status === "Ready for Turn-In"; }
    // Repeatables reset to "Not Started" on completion; completions>0 keeps
    // them in the done bucket ("Available again", per the GMCP contract).
    function questDone(q) {
        return q.status === "Completed" ||
            (!!q.repeatable && q.status === "Not Started" && (q.completions || 0) > 0);
    }
    function questTrackedOn(id) { return questTracked.indexOf(id) !== -1; }
    function questStatusLabel(q) {
        if (q.repeatable && q.status === "Not Started" && (q.completions || 0) > 0) {
            return "Available again (completed " + q.completions + "×)";
        }
        if (q.repeatable && q.status === "Completed" && (q.completions || 0) > 1) {
            return "Completed " + q.completions + "×";
        }
        return q.status;
    }
    function questStatusClass(q) {
        if (q.status === "Ready for Turn-In") return "qst-ready";
        if (q.status === "Failed") return "qst-failed";
        if (questDone(q)) return "qst-done";
        return "qst-progress";
    }

    // ------------------------------------------------------------------
    // Season (Char.Season) — identity + countdown, the engagement track
    // (progress, milestones, per-activity breakdown), essence, and the
    // active global events. isharmud/ishar-mud#1845.
    // ------------------------------------------------------------------
    var lastSeasonBody = null;
    function applySeason(data) {
        var body = "";
        try { body = JSON.stringify(data || {}); } catch (e) {}
        var changed = lastSeasonBody !== null && body !== lastSeasonBody;
        lastSeasonBody = body;
        var s = data || {};
        // The feed sends seconds-remaining; store an absolute expiry and tick it
        // down locally (like cooldowns) so the countdown stays honest between the
        // infrequent season pushes.
        S.season = {
            id: s.season_id,
            name: String(s.name || ""),
            endsAt: Number(s.ends_in) > 0 ? now() + Number(s.ends_in) : 0,
            essence: s.essence || null,
            eng: s.engagement || null,
            // Fated viewers only (GMCP 11.12.0); absent means "not a Fated".
            tension: s.tension || null
        };
        updateMicro();
        renderVitals();   // the topbar season pill becomes a launcher
        if (overlayVisible("season")) renderSeason();
        if (changed && !overlayVisible("season")) markOverlayUnread("season", true);
    }

    // Coarse countdown for a multi-day season ("12d 6h", "6h 20m", "18m").
    // fmtDur caps at a day, so the season scale needs its own.
    function fmtSeasonLeft(secs) {
        secs = Math.floor(Number(secs) || 0);
        if (secs <= 0) return "ended";
        var d = Math.floor(secs / 86400),
            h = Math.floor((secs % 86400) / 3600),
            m = Math.floor((secs % 3600) / 60);
        if (d > 0) return d + "d" + (h ? " " + h + "h" : "");
        if (h > 0) return h + "h" + (m ? " " + m + "m" : "");
        if (m > 0) return m + "m";
        return "<1m";
    }

    // Placeholder reward rows (seeded but not yet named in the game DB) arrive as
    // "Placeholder ..." over GMCP; show them as pending rather than leaking it.
    function seasonReward(t) {
        t = String(t || "");
        return (!t || /placeholder/i.test(t)) ? "Reward pending" : t;
    }
    function seasonPct(v, dp) {
        v = Number(v) || 0;
        return (dp === 0 || v % 1 === 0) ? v.toFixed(0) + "%" : v.toFixed(1) + "%";
    }
    var SEASON_AXES = {
        crafting: { label: "Crafting", cls: "ax-craft" },
        exploration: { label: "Exploration", cls: "ax-explore" },
        general: { label: "General / Play", cls: "ax-general" }
    };

    function seasonSection(label, kids) {
        return el("div", { class: "season-sec" },
            [el("div", { class: "season-sec-h", text: label })].concat(kids || []));
    }

    function tickSeasonCountdown() {
        var node = dom.season && dom.season.querySelector(".season-count b");
        if (!node || !S.season || !S.season.endsAt) return;
        var left = Math.max(0, S.season.endsAt - now());
        node.textContent = left > 0 ? fmtSeasonLeft(left) : "Season ended";
    }

    function renderSeason() {
        var host = dom.season;
        if (!host) return;
        var s = S.season;
        if (!s) {
            fill(host, el("div", { class: "panel-empty", text: "Season details load when you enter the game." }));
            return;
        }
        var secs = [];

        var idText = "Season" + (s.id != null ? " " + s.id : "");
        var head = el("div", { class: "season-id" }, [
            el("span", { class: "season-id-name", text: s.name ? idText + " · " + s.name : idText })
        ]);
        if (s.endsAt) {
            var left = Math.max(0, s.endsAt - now());
            head.appendChild(el("span", { class: "season-count" }, [
                left > 0 ? "Ends in " : "",
                el("b", { text: left > 0 ? fmtSeasonLeft(left) : "Season ended" })
            ]));
        }
        secs.push(head);

        if (s.tension) secs.push(seasonSection("Tension", tensionBlock(s.tension)));

        var eng = s.eng;
        if (eng) secs.push(seasonSection("Engagement Track", engagementBlock(eng)));

        if (s.essence) {
            var tiles = [
                seasonTile(s.essence.current, "Current"),
                seasonTile(s.essence.lifetime, "Lifetime")
            ];
            if (s.essence.this_season != null) tiles.push(seasonTile(s.essence.this_season, "This Season"));
            secs.push(seasonSection("Essence", el("div", { class: "season-tiles" }, tiles)));
        }

        if (eng && eng.axes && eng.axes.length) secs.push(seasonSection("Progress by Activity", axisBars(eng.axes)));
        if (eng && eng.milestones && eng.milestones.length) secs.push(seasonSection("Milestones", milestoneList(eng.milestones)));

        var events = (S.time && S.time.events) || [];
        if (events.length) {
            var chips = events.map(function (e) {
                return el("span", { class: "season-event" }, [
                    "⚑ " + (e.name || "Event"),
                    e.seconds ? el("b", { text: " " + fmtDur(e.seconds) }) : null
                ]);
            });
            secs.push(seasonSection("Active Events", el("div", { class: "season-events" }, chips)));
        }

        fill(host, secs);
    }

    // ------------------------------------------------------------------
    // Settings — the one settings screen. A rail of families grouped by
    // scope (this character / the account / this device) beside the selected
    // family's pane; phones drill down from the rail into a family.
    //
    // Game families come from Char.Settings (isharmud/ishar-mud#2023), which
    // is the whole model: rows, order, bounds and the command that changes
    // each one all arrive in it, so nothing here knows the `settings`
    // grammar. A family is one (tier, group) bucket of the feed; character
    // families can flip between the live value (`value`/`set`) and the
    // account's new-character default (`default`/`set_default`).
    //
    // Game controls are never optimistic: one sends its command and shows a
    // pending state; only the next feed moves it. A refused or no-op command
    // sends no feed, so the pending state times out into a "no change" note.
    // Device families are the page's own settings (api.client) and apply at once.
    // ------------------------------------------------------------------
    var SETTINGS_LABELS = {
        "char:": "Gameplay", "char:autoloot": "Autoloot", "char:verbose": "Verbose messages",
        "char:prompt": "Prompt", "acct:": "Terminal", "acct:color": "Colors"
    };
    var SETTINGS_SCOPES = {
        "char": { icon: "person" },
        acct: { label: "Account", icon: "people" },
        dev: { label: "This device", icon: "laptop" }
    };
    var CLIENT_FAMILIES = [
        { key: "dev:input", label: "Input", rows: [
            { name: "keepInput", desc: "Keep the command in the input after sending" },
            { name: "stack", desc: "Chain commands with ;  (open door;n;look sends three)" }
        ] },
        { key: "dev:notify", label: "Notifications", rows: [
            { name: "titleBadge", desc: "Unread count in the tab title" },
            { name: "notifyTells", notify: true, desc: "A tell, reply, or whisper" },
            { name: "notifyBeep", notify: true, desc: "A game beep" },
            { name: "notifyHit", notify: true, desc: "Taking damage" },
            { name: "notifyHealth", notify: true, desc: "Health running low" },
            { name: "healthThreshold", notify: true, needs: "notifyHealth",
              min: 5, max: 95, step: 5, unit: "%", desc: "Low-health threshold" }
        ] },
        { key: "dev:keys", label: "Keys & commands", keys: true }
    ];
    var SETTINGS_PENDING_MS = 4000;
    var SETTINGS_BURST_MS = 250;
    var settingsFamily = null;
    try { settingsFamily = localStorage.getItem("ishar.settingsFamily"); } catch (e) {}
    var settingsNav = true;         // phones: the family list (true) or one family's pane
    var settingsDefaults = false;   // character families: editing new-character defaults
    var settingsShown = null;       // family key of the last render, for scroll keeping
    var settingsPending = {};   // row key → timeout id
    var settingsMiss = {};      // row key → true: the last command changed nothing
    var settingsDraft = {};     // row key → unsaved text
    var settingsCopyArmed = false;

    function clearSettingsPending() {
        Object.keys(settingsPending).forEach(function (k) { clearTimeout(settingsPending[k]); });
        settingsPending = {};
        settingsMiss = {};
        settingsCopyArmed = false;
    }

    function applySettings(data) {
        var d = data || {};
        var known = { bool: 1, int: 1, "enum": 1, string: 1 };
        S.settings = {
            prompt: String(d.prompt || ""),
            rows: (Array.isArray(d.settings) ? d.settings : []).filter(function (r) {
                return r && r.name && r.set && known[r.type] &&
                    (r.tier === "account" || r.tier === "character");
            }),
            toggles: (Array.isArray(d.toggles) ? d.toggles : []).filter(function (t) {
                return t && t.name && t.toggle;
            })
        };
        clearSettingsPending();
        Object.keys(settingsDraft).forEach(function (k) {
            var cur = settingsValueByKey(k);
            if (cur == null || String(cur) === settingsDraft[k]) delete settingsDraft[k];
        });
        refreshSettings();
    }
    function refreshSettings() {
        if (overlayVisible("settings")) renderSettings();
    }
    // `family` jumps straight to one (F1 → the key reference); without it the
    // gear opens wherever the player last was.
    function toggleSettings(family) {
        var open = overlayVisible("settings");
        if (open && (!family || family === settingsFamily)) { toggleOverlay("settings"); return; }
        if (family) { settingsFamily = family; settingsNav = false; }
        if (open) renderSettings(); else toggleOverlay("settings");
    }

    function settingsKey(scope, name) { return scope + ":" + name; }
    function settingsValueByKey(key) {
        var i = key.indexOf(":"), scope = key.slice(0, i), name = key.slice(i + 1);
        var rows = (S.settings && S.settings.rows) || [];
        for (var r = 0; r < rows.length; r++) {
            if (rows[r].name === name) return scope === "def" ? rows[r]["default"] : rows[r].value;
        }
        return null;
    }
    function settingsRow(name) {
        var rows = (S.settings && S.settings.rows) || [];
        for (var i = 0; i < rows.length; i++) if (rows[i].name === name) return rows[i];
        return null;
    }
    function settingsOwner() {
        return (S.status && S.status.name) ? String(S.status.name) : "This character";
    }
    // `string` values go out verbatim (a prompt may end in a space), so they
    // bypass safeCmd's whitespace collapse — control characters and the
    // row's own `max` are the only edits.
    function settingsText(v, max) {
        v = String(v == null ? "" : v).replace(/[\x00-\x1f\x7f]/g, "");
        return max > 0 ? v.slice(0, max) : v;
    }
    function settingsArg(row, v) {
        if (row.type === "bool") return v ? "on" : "off";
        if (row.type === "int") return String(Math.round(clamp(v, Number(row.min) || 0, Number(row.max) || 0)));
        if (row.type === "string") return settingsText(v, Number(row.max) || 0);
        return safeCmd(v);
    }

    function settingsSend(key, cmd) {
        var base = safeCmd(cmd.base);
        if (!base || !S.connected) return;
        var line = cmd.arg == null ? base : base + " " + cmd.arg;
        clearTimeout(settingsPending[key]);
        delete settingsMiss[key];
        settingsPending[key] = setTimeout(function () {
            delete settingsPending[key];
            settingsMiss[key] = true;
            if (overlayVisible("settings")) renderSettings();
        }, SETTINGS_PENDING_MS);
        // api.send hands focus to the command line on desktop; a keyboard
        // user working down the panel keeps their place instead.
        var active = document.activeElement;
        api.send(line);
        if (active && dom.settings && dom.settings.contains(active)) active.focus();
        renderSettings();
    }
    function settingsCommit(row, scope, v) {
        var isDef = scope === "def";
        var cur = isDef ? row["default"] : row.value;
        var arg = settingsArg(row, v);
        if (arg === settingsArg(row, cur) || (row.type === "string" && !arg)) return;
        settingsSend(settingsKey(scope, row.name), { base: isDef ? row.set_default : row.set, arg: arg });
    }

    // Character rows whose live value and new-character default disagree.
    function settingsDiffers(row) {
        return row.tier === "character" && row.set_default && row["default"] !== undefined &&
            settingsArg(row, row.value) !== settingsArg(row, row["default"]);
    }
    function settingsCount(n) {
        return n === 1 ? "1 setting differs" : n + " settings differ";
    }
    function settingsCopyToDefaults(rows) {
        rows = rows.filter(settingsDiffers);
        settingsCopyArmed = false;
        rows.forEach(function (row, i) {
            setTimeout(function () {
                if (S.settings) settingsCommit(row, "def", row.value);
            }, i * SETTINGS_BURST_MS);
        });
    }

    // The box snaps back to `on` at once; whoever owns the value re-renders
    // when it really changes.
    function settingsSwitch(key, label, on, off, change) {
        return el("span", { class: "set-ctl form-switch ac-switch" }, el("input", {
            type: "checkbox", role: "switch", class: "form-check-input",
            "data-skey": key, "aria-label": label, disabled: off, checked: !!on,
            onchange: function (ev) {
                var want = ev.target.checked;
                ev.target.checked = !!on;
                change(want);
            }
        }));
    }
    function settingsRange(key, label, r, val, off, change) {
        var out = el("output", { class: "set-num", text: val + (r.unit || "") });
        var timer = null;
        return el("span", { class: "set-ctl set-ctl--int" }, [
            el("input", {
                type: r.max - r.min <= 100 ? "range" : "number", class: "set-range",
                min: String(r.min), max: String(r.max), step: String(r.step || 1), value: String(val),
                "data-skey": key, "aria-label": label, disabled: off,
                oninput: function (ev) { out.textContent = ev.target.value + (r.unit || ""); },
                // Arrow keys fire `change` per step; settle before committing.
                onchange: function (ev) {
                    var v = Number(ev.target.value);
                    clearTimeout(timer);
                    timer = setTimeout(function () { change(v); }, 350);
                }
            }),
            out
        ]);
    }
    function settingsControl(row, scope, off) {
        var key = settingsKey(scope, row.name);
        var val = scope === "def" ? row["default"] : row.value;
        var label = String(row.desc || row.name);
        if (row.type === "bool") {
            return settingsSwitch(key, label, val, off, function (want) { settingsCommit(row, scope, want); });
        }
        if (row.type === "int") {
            return settingsRange(key, label, { min: Number(row.min) || 0, max: Number(row.max) || 0 },
                val, off, function (v) { settingsCommit(row, scope, v); });
        }
        if (row.type === "enum") {
            var opts = Array.isArray(row.options) ? row.options : [];
            // The server refuses a foreground that matches the background.
            var clash = row.name === "foreground" ? settingsRow("background")
                : row.name === "background" ? settingsRow("foreground") : null;
            var blocked = clash ? String(clash.value) : null;
            var chips = opts.length <= 4 && opts.every(function (o) { return String(o.label || o.value).length <= 10; });
            if (chips) {
                return el("span", { class: "set-ctl set-chips", role: "group", "aria-label": label },
                    opts.map(function (o, i) {
                        var on = String(o.value) === String(val);
                        return el("button", {
                            type: "button", class: "ab-chip" + (on ? " on" : ""),
                            "aria-pressed": on ? "true" : "false", disabled: off,
                            "data-skey": key + "#" + i, text: String(o.label || o.value),
                            onclick: function () { settingsCommit(row, scope, o.value); }
                        });
                    }));
            }
            return el("span", { class: "set-ctl" }, el("select", {
                class: "set-select", "data-skey": key, "aria-label": label, disabled: off,
                onchange: function (ev) { settingsCommit(row, scope, ev.target.value); }
            }, opts.map(function (o) {
                var v = String(o.value);
                return el("option", {
                    value: v, text: String(o.label || o.value),
                    selected: v === String(val), disabled: v === blocked && v !== String(val)
                });
            })));
        }
        return null;
    }

    function settingsStringRow(row, scope, off) {
        var key = settingsKey(scope, row.name);
        var val = String((scope === "def" ? row["default"] : row.value) || "");
        var max = Number(row.max) || 0;
        var draft = settingsDraft[key] != null ? settingsDraft[key] : val;
        var save = el("button", {
            type: "button", class: "hud-btn", text: "Save", disabled: off || draft === val || !draft,
            onclick: function () { settingsCommit(row, scope, input.value); }
        });
        var count = el("span", { class: "set-count", text: max ? draft.length + "/" + max : "" });
        var input = el("input", {
            type: "text", class: "set-text", value: draft, maxlength: max || null,
            spellcheck: "false", autocomplete: "off", autocapitalize: "off",
            "data-skey": key, "aria-label": String(row.desc || row.name), disabled: off,
            oninput: function (ev) {
                var v = settingsText(ev.target.value, max);
                if (v === val) delete settingsDraft[key]; else settingsDraft[key] = v;
                save.disabled = v === val || !v;
                if (max) count.textContent = v.length + "/" + max;
            },
            onkeydown: function (ev) {
                if (ev.key === "Enter") { ev.preventDefault(); settingsCommit(row, scope, ev.target.value); }
                // Esc drops an unsaved edit before it is allowed to close the window.
                else if (ev.key === "Escape" && settingsDraft[key] != null) {
                    ev.stopPropagation();
                    delete settingsDraft[key];
                    renderSettings();
                }
            }
        });
        var which = { melee_prompt: "melee", caster_prompt: "caster" }[row.name];
        var live = scope === "set" && which && S.settings.prompt
            ? el("span", { class: "set-tag" + (which === S.settings.prompt ? " on" : ""),
                text: which === S.settings.prompt ? "In use" : "Idle" })
            : null;
        return el("div", { class: settingsRowClass("set-row set-row--text", key, row, scope) }, [
            el("div", { class: "set-label" }, [String(row.desc || row.name), live]),
            el("div", { class: "set-textline" }, [input, count, save]),
            settingsNote(key)
        ]);
    }

    function settingsRowClass(base, key, row, scope) {
        return base + (settingsPending[key] ? " pending" : "") +
            (row && scope !== "tog" && settingsDiffers(row) ? " differs" : "");
    }
    function settingsNote(key) {
        return settingsMiss[key]
            ? el("div", { class: "set-miss", role: "status", text: "No change — the game's reply is in the terminal." })
            : null;
    }
    function settingsRowNode(row, scope, off) {
        if (row.type === "string") return settingsStringRow(row, scope, off);
        var key = settingsKey(scope, row.name);
        var other = scope === "def" ? "this character" : "your new-character default";
        return el("div", {
            class: settingsRowClass("set-row", key, row, scope),
            title: settingsDiffers(row) ? "Differs from " + other : null,
            "aria-busy": settingsPending[key] ? "true" : null
        }, [
            el("div", { class: "set-label" }, [String(row.desc || row.name), settingsNote(key)]),
            settingsControl(row, scope, off)
        ]);
    }
    function settingsToggleNode(t) {
        var key = settingsKey("tog", t.name);
        var label = String(t.desc || t.name);
        return el("div", {
            class: settingsRowClass("set-row", key), "aria-busy": settingsPending[key] ? "true" : null
        }, [
            el("div", { class: "set-label" }, [label, settingsNote(key)]),
            settingsSwitch(key, label, t.value, false, function () { settingsSend(key, { base: t.toggle }); })
        ]);
    }

    // The rail's model. A tier's rows bucket by `group` in first-appearance
    // order, ungrouped rows leading — the in-game menu order with each submenu
    // gathered — so a group the game adds later is a family with no change here.
    function settingsFamilies() {
        var st = S.settings, out = [];
        function bucket(scope, rows) {
            var order = [""], by = { "": [] };
            rows.forEach(function (r) {
                var g = r.group || "";
                if (!by[g]) { by[g] = []; order.push(g); }
                by[g].push(r);
            });
            order.forEach(function (g) {
                if (!by[g].length) return;
                out.push({
                    key: scope + ":" + g, scope: scope, group: g, rows: by[g],
                    label: SETTINGS_LABELS[scope + ":" + g] || g.charAt(0).toUpperCase() + g.slice(1)
                });
            });
        }
        if (st) {
            bucket("char", st.rows.filter(function (r) { return r.tier === "character"; }));
            if (st.toggles.length) {
                out.push({ key: "char:#modes", scope: "char", label: "Channels & modes", toggles: st.toggles });
            }
            bucket("acct", st.rows.filter(function (r) { return r.tier === "account"; }));
        }
        if (api.client) {
            CLIENT_FAMILIES.forEach(function (f) {
                out.push({ key: f.key, scope: "dev", label: f.label, client: f });
            });
        }
        return out;
    }
    function settingsScopeLabel(scope) {
        return SETTINGS_SCOPES[scope].label || settingsOwner();
    }

    function settingsNavNode(fams, current) {
        var kids = [], scope = null;
        fams.forEach(function (f) {
            if (f.scope !== scope) {
                scope = f.scope;
                kids.push(el("div", { class: "set-nav-h" },
                    [biSvg(SETTINGS_SCOPES[scope].icon), el("span", { text: settingsScopeLabel(scope) })]));
            }
            var on = f === current;
            kids.push(el("button", {
                type: "button", class: "set-nav-item", "data-skey": "nav:" + f.key,
                "aria-current": on ? "page" : null,
                onclick: function () {
                    settingsFamily = f.key;
                    settingsNav = false;
                    settingsCopyArmed = false;
                    try { localStorage.setItem("ishar.settingsFamily", f.key); } catch (e) {}
                    renderSettings();
                }
            }, [
                el("span", { text: f.label }),
                (f.rows || []).some(settingsDiffers) ? el("span", { class: "set-dot", title: "Differs from your new-character defaults" }) : null,
                biSvg("chevron-right")
            ]));
        });
        if (!S.settings) {
            kids.push(el("p", { class: "set-nav-note", text: "Character and account settings appear once you're in the game." }));
        }
        return el("nav", { class: "set-nav", "aria-label": "Settings" }, kids);
    }

    function settingsGameList(fam, scope) {
        var ansi = settingsRow("ansi");
        var off = fam.group === "color" && !!ansi && ansi.type === "bool" && ansi.value === false;
        var compact = fam.rows.length > 4 && fam.rows.every(function (r) { return r.type === "bool"; });
        return [
            off ? el("div", { class: "set-hint", text: "Turn on ANSI terminal support (under Terminal) to change colors." }) : null,
            el("div", { class: "set-list" + (compact ? " set-list--grid" : "") },
                fam.rows.map(function (r) { return settingsRowNode(r, scope, off); }))
        ];
    }

    function settingsCharPane(fam) {
        var name = settingsOwner();
        if (fam.toggles) {
            return [
                el("p", { class: "set-scope", text: "Only " + name + ". These switch on the spot and have no new-character default." }),
                el("div", { class: "set-list" }, fam.toggles.map(settingsToggleNode))
            ];
        }
        var hasDefaults = fam.rows.some(function (r) { return r.set_default && r["default"] !== undefined; });
        var defaults = settingsDefaults && hasDefaults;
        var differing = fam.rows.filter(settingsDiffers);
        var kids = [];
        if (hasDefaults) {
            kids.push(el("div", { class: "set-edit ac-seg", role: "radiogroup", "aria-label": "Which values to edit" },
                [[false, name, "person"], [true, "New characters", "person-plus"]].map(function (o) {
                    var id = "set-edit-" + (o[0] ? "def" : "live");
                    return [
                        el("input", {
                            type: "radio", class: "btn-check", name: "set-edit", id: id,
                            "data-skey": "edit:" + id, checked: defaults === o[0],
                            onchange: function () { settingsDefaults = o[0]; settingsCopyArmed = false; renderSettings(); }
                        }),
                        el("label", { class: "ac-seg__item", "for": id }, [biSvg(o[2]), el("span", { text: o[1] })])
                    ];
                }).reduce(function (x, y) { return x.concat(y); }, [])));
        }
        kids.push(el("p", { class: "set-scope", text: defaults
            ? "What every new character starts with — the only settings that carry into a new season. Changing them never touches " + name + " or any other existing character."
            : "Only " + name + "." + (hasDefaults ? " Each new character starts from your New characters values instead." : "") }));
        if (differing.length) {
            var legend = el("span", { class: "set-legend" }, [
                el("span", { class: "set-dot" }),
                settingsCount(differing.length) + (defaults ? " from " + name + "'s." : " from your new-character default.")
            ]);
            kids.push(defaults ? el("div", { class: "set-copy" }, [
                legend,
                el("button", {
                    type: "button", class: "hud-btn" + (settingsCopyArmed ? " armed" : ""), "data-skey": "copy",
                    text: settingsCopyArmed ? "Confirm: overwrite " + differing.length + " default" + (differing.length === 1 ? "" : "s")
                        : "Use " + name + "'s",
                    onclick: function () {
                        if (!settingsCopyArmed) { settingsCopyArmed = true; renderSettings(); }
                        else settingsCopyToDefaults(fam.rows);
                    }
                })
            ]) : legend);
        }
        var rows = defaults ? fam.rows.filter(function (r) { return r.set_default && r["default"] !== undefined; }) : fam.rows;
        return kids.concat(settingsGameList({ group: fam.group, rows: rows }, defaults ? "def" : "set"));
    }

    function settingsClientRow(r, blocked) {
        var key = "dev:" + r.name, val = api.client.get(r.name);
        var off = blocked || (r.needs && !api.client.get(r.needs));
        var change = function (v) { api.client.set(r.name, v, refreshSettings); };
        return el("div", { class: "set-row" }, [
            el("div", { class: "set-label", text: r.desc }),
            r.max ? settingsRange(key, r.desc, r, val, off, change) : settingsSwitch(key, r.desc, val, off, change)
        ]);
    }
    function settingsClientPane(f) {
        var kids = [el("p", { class: "set-scope", text: f.keys
            ? "Every hotkey and client command. /help prints the same list in the terminal."
            : "Saved in this browser only — your other devices keep their own." })];
        if (f.keys) {
            var box = el("div", { class: "set-keys" });
            api.client.keys(box);
            return kids.concat(box);
        }
        var plain = f.rows.filter(function (r) { return !r.notify; });
        var notify = f.rows.filter(function (r) { return r.notify; });
        if (plain.length) kids.push(el("div", { class: "set-list" }, plain.map(function (r) { return settingsClientRow(r, false); })));
        var state = api.client.notifyState();
        if (notify.length && state !== "unsupported") {
            kids.push(el("h4", { class: "ap-h", text: "Notify me while this tab is hidden" }));
            if (state === "denied") {
                kids.push(el("div", { class: "set-hint", text: "Notifications are blocked for this site in your browser settings." }));
            }
            kids.push(el("div", { class: "set-list" }, notify.map(function (r) { return settingsClientRow(r, state === "denied"); })));
        }
        return kids;
    }

    function renderSettings() {
        var host = dom.settings;
        if (!host) return;
        var fams = settingsFamilies();
        var fam = fams.filter(function (f) { return f.key === settingsFamily; })[0] || fams[0];
        if (!fam) {
            fill(host, el("div", { class: "panel-empty", text: "Settings load when you enter the game." }));
            return;
        }
        var oldPane = host.querySelector(".set-pane"), scroller = host.parentNode;
        var keep = settingsShown === fam.key;
        var paneTop = keep && oldPane ? oldPane.scrollTop : 0;
        var outerTop = keep && scroller ? scroller.scrollTop : 0;
        var active = document.activeElement;
        var focusKey = active && host.contains(active) ? active.getAttribute("data-skey") : null;
        var caret = focusKey && active.type === "text" ? [active.selectionStart, active.selectionEnd] : null;
        settingsShown = fam.key;

        var body = fam.scope === "char" ? settingsCharPane(fam)
            : fam.scope === "dev" ? settingsClientPane(fam.client)
            : [el("p", { class: "set-scope", text: "Shared by every character on your account, in every session." })]
                .concat(settingsGameList(fam, "set"));
        var pane = el("section", { class: "set-pane", "aria-label": fam.label }, [
            el("div", { class: "set-pane-h" }, [
                el("button", {
                    type: "button", class: "set-back", "data-skey": "back", "aria-label": "All settings",
                    onclick: function () { settingsNav = true; renderSettings(); }
                }, [biSvg("chevron-left"), el("span", { text: "Settings" })]),
                el("h3", { class: "set-title", text: fam.label }),
                // The character/new-characters toggle already names the scope.
                body[0].classList.contains("set-edit") ? null
                    : el("span", { class: "set-chip" }, [biSvg(SETTINGS_SCOPES[fam.scope].icon), el("span", { text: settingsScopeLabel(fam.scope) })])
            ])
        ].concat(body));

        fill(host, el("div", { class: "set" + (settingsNav ? " set--nav" : "") }, [settingsNavNode(fams, fam), pane]));
        pane.scrollTop = paneTop;
        if (scroller) scroller.scrollTop = outerTop;
        if (focusKey) {
            var again = host.querySelector('[data-skey="' + focusKey.replace(/["\\]/g, "\\$&") + '"]');
            if (again && !again.disabled) {
                again.focus();
                if (caret) { try { again.setSelectionRange(caret[0], caret[1]); } catch (e) {} }
            }
        }
    }

    // ------------------------------------------------------------------
    // Tension (the `tension` block of Char.Season; Fated viewers only).
    // Weights and burden arrive in integer tenths; `locked` is the life's
    // authoritative net Tension and -1 while the terminal shows the tying
    // prompt. Nothing is recomputed here — the game owns every number.
    // ------------------------------------------------------------------
    function tenths(v) {
        v = Math.trunc(Number(v) || 0);
        var a = Math.abs(v);
        return (v < 0 ? "-" : "") + Math.floor(a / 10) + "." + (a % 10);
    }
    var RARITY_NAMES = ["common", "uncommon", "rare", "epic", "legendary"];
    function tensionPillTip(tn) {
        if (tn.locked < 0) return "The loom is asking for knots — answer in the terminal; open Season for the menu";
        var tip = "Tension " + tn.locked + " · remort " + tn.remorts + " of " + tn.summit;
        if (tn.remorts >= tn.summit) tip += " — the eleventh prayer ascends";
        return tip + " · open Season for the knots";
    }
    function tensionBlock(tn) {
        var out = [];
        var atSummit = Number(tn.remorts) >= Number(tn.summit);
        if (tn.locked < 0) {
            out.push(el("div", { class: "tn-asking", text:
                "The loom is asking for knots. Answer the prompt in the terminal — this life's Tension is set the moment they are tied." }));
        } else {
            out.push(el("div", { class: "season-tiles" }, [
                seasonTile(tn.locked, "Tension"),
                el("div", { class: "season-tile" + (atSummit ? " tn-summit" : "") }, [
                    el("span", { class: "season-tile-n" }, [String(tn.remorts), el("small", { text: " of " + tn.summit })]),
                    el("span", { class: "season-tile-l", text: "Remorts" })
                ])
            ]));
            out.push(el("div", { class: "tn-line", text: atSummit
                ? "At the summit — the eleventh prayer ascends."
                : "Locked when this thread was spun: knots " + tenths(tn.knot_weight) + ", loom burden now " + tenths(tn.burden) + "." }));
        }

        var knots = tn.knots || [];
        out.push(el("div", { class: "tn-h" }, [
            el("span", { text: "Knots" }),
            el("span", { class: "tn-n", text: knots.length ? tenths(tn.knot_weight) : "none" })
        ]));
        if (knots.length) {
            out.push(el("div", { class: "tn-rows" }, knots.map(function (k) {
                return el("div", { class: "tn-row" }, [
                    el("div", { class: "tn-row-h" }, [
                        el("span", { class: "tn-name", text: k.name || "—" }),
                        el("span", { class: "tn-w", text: tenths(k.weight) })
                    ]),
                    k.rule ? el("div", { class: "tn-rule", text: k.rule }) : null
                ]);
            })));
        } else if (tn.locked >= 0) {
            out.push(el("div", { class: "tn-empty", text: "No knots tied — this life is played at Tension 0: the full game, one climb's pay, no rank." }));
        }

        var threads = tn.threads || [];
        out.push(el("div", { class: "tn-h" }, [
            el("span", { text: "Loom burden" }),
            el("span", { class: "tn-n", text: tenths(tn.burden) })
        ]));
        if (threads.length) {
            out.push(el("div", { class: "tn-rows" }, threads.map(function (t) {
                var rarity = RARITY_NAMES[clamp(t.rarity, 0, RARITY_NAMES.length - 1)];
                return el("div", { class: "tn-row tn-thread" }, [
                    el("span", { class: "tn-name", text: t.name || "—" }),
                    el("span", { class: "tn-meta", text: rarity + " · " + (t.level != null ? "lvl " + t.level : "") }),
                    el("span", { class: "tn-w", text: tenths(t.burden) })
                ]);
            })));
        } else {
            out.push(el("div", { class: "tn-empty", text: "No threads bound yet — the first bind comes with the first remort." }));
        }

        out.push(el("div", { class: "tn-h" }, [el("span", { text: "This season" })]));
        out.push(el("div", { class: "season-tiles" }, [
            seasonTile(tn.climb_pay, "Climb pay"),
            seasonTile(tn.woven, "Woven"),
            seasonTile(tn.loose, "Loose"),
            seasonTile(tn.best, "Best"),
            seasonTile(tn.lifetime_best, "Lifetime best")
        ]));
        out.push(el("div", { class: "tn-line", text:
            "Climb pay is your three best runs, loose essence among them, or your season remorts (" + (Number(tn.season_remorts) || 0) + " so far) where those come to more. Neither woven nor loose is lost on death. Only a completed climb sets a best." }));
        return out;
    }

    function engagementBlock(eng) {
        var out = [];
        var prog = clamp(Number(eng.progress) || 0, 0, 100);
        var total = (eng.milestones || []).length;
        var unclaimed = Math.max(0, Math.floor(Number(eng.unclaimed)) || 0);
        var top = [
            el("span", { class: "eng-pct", text: (Number(eng.progress) || 0).toFixed(1) + "%" }),
            el("span", { class: "eng-sub" }, [
                el("b", { text: String(Number(eng.milestones_done) || 0) }),
                " of " + total + " milestones"
            ])
        ];
        if (unclaimed > 1) {
            top.push(el("button", {
                class: "season-ms-claim", "data-cmd": "season claim all",
                text: "Claim all (" + unclaimed + ")"
            }));
        } else if (unclaimed === 1) {
            top.push(el("span", { class: "season-pill warn", text: "1 to claim" }));
        }
        out.push(el("div", { class: "eng-top" }, top));

        var wrap = el("div", { class: "eng-track-wrap" }, [
            el("div", { class: "eng-track" }, [
                el("div", { class: "eng-fill", style: "width:" + prog + "%" })
            ])
        ]);
        (eng.milestones || []).forEach(function (m) {
            var at = clamp(Number(m.at) || 0, 0, 100);
            wrap.appendChild(el("span", {
                class: "eng-tick" + (m.done ? " done" : "") + (at >= 100 ? " cap" : ""),
                style: "left:" + at + "%"
            }));
        });
        out.push(wrap);

        if (eng.next) {
            out.push(el("div", { class: "eng-next" }, [
                "Next: ", el("b", { text: seasonPct(eng.next.remaining) }), " to go → ",
                el("b", { text: seasonReward(eng.next.reward) }),
                " (at " + seasonPct(eng.next.at, 0) + ")"
            ]));
        } else if (total) {
            out.push(el("div", { class: "eng-next complete", text: "Track complete — every milestone reached." }));
        }

        var perks = [];
        if (Number(eng.xp_bonus_pct) > 0) perks.push(el("span", { class: "season-pill accent", text: "+" + eng.xp_bonus_pct + "% XP" }));
        if (Number(eng.shop_discount_pct) > 0) perks.push(el("span", { class: "season-pill ok", text: "−" + eng.shop_discount_pct + "% shops" }));
        if (perks.length) out.push(el("div", { class: "season-perks" }, perks));
        return out;
    }

    function seasonTile(v, label) {
        return el("div", { class: "season-tile" }, [
            el("span", { class: "season-tile-n", text: Number(v || 0).toLocaleString() }),
            el("span", { class: "season-tile-l", text: label })
        ]);
    }

    function axisBars(axes) {
        return el("div", { class: "season-bars" }, axes.map(function (a) {
            var cap = Number(a.cap) || 0, earned = Number(a.earned) || 0;
            var w = cap > 0 ? clamp(Math.round(earned / cap * 100), 0, 100) : 0;
            var meta = SEASON_AXES[a.key] || { label: a.key || "—", cls: "ax-general" };
            return el("div", { class: "season-bar" }, [
                el("span", { class: "season-bar-l", text: meta.label }),
                el("span", { class: "season-bar-track" }, [
                    el("span", { class: "season-bar-fill " + meta.cls, style: "width:" + w + "%" })
                ]),
                el("span", { class: "season-bar-n" }, [
                    el("b", { text: Number(earned).toLocaleString() }), " / " + Number(cap).toLocaleString()
                ])
            ]);
        }));
    }

    // A reached milestone waits for its claim (server contract #1883): the
    // Claim button sends `season claim <n>` to the focused session, so the
    // connected character — the one this HUD is looking at — receives it.
    function milestoneList(ms) {
        var nextSeen = false;
        return el("div", { class: "season-ms" }, ms.map(function (m) {
            var done = !!m.done;
            var claimable = !!m.claimable && Number(m.n) > 0;
            var isNext = !done && !nextSeen;
            if (isNext) nextSeen = true;
            var at = Number(m.at) || 0;
            var cap = at >= 100;
            var row = el("div", {
                class: "season-ms-row" + (done ? " done" : " locked")
                    + (isNext ? " next" : "") + (claimable ? " claimable" : "")
            }, [
                el("span", { class: "season-ms-mk", text: claimable ? "!" : (done ? "✓" : (cap ? "◆" : "○")) }),
                el("span", { class: "season-ms-at", text: seasonPct(at, 0) }),
                el("span", { class: "season-ms-rw", text: seasonReward(m.reward) })
            ]);
            if (claimable) {
                row.appendChild(el("button", {
                    class: "season-ms-claim",
                    "data-cmd": "season claim " + Math.floor(Number(m.n)),
                    text: "Claim"
                }));
            } else if (isNext) row.appendChild(el("span", { class: "season-ms-badge", text: "Next" }));
            else if (cap) row.appendChild(el("span", { class: "season-ms-badge cap", text: "Capstone" }));
            return row;
        }));
    }

    // ------------------------------------------------------------------
    // Achievements (Char.Achievements) — account standing: points, catalog +
    // completion stamps, live per-criterion state. Rows arrive pre-sorted in
    // the in-game command's category order; hidden achievements only ever
    // arrive once earned (server-side rule), so no masking happens here.
    // ------------------------------------------------------------------
    var lastAchvBody = null;
    function applyAchievements(data) {
        var body = "";
        try { body = JSON.stringify(data || {}); } catch (e) {}
        var changed = lastAchvBody !== null && body !== lastAchvBody;
        lastAchvBody = body;
        S.achievements = {
            points: Number(data && data.points) || 0,
            rows: (data && data.achievements) || []
        };
        updateMicro();
        renderTrain();   // the Character overlay's achievements row tracks this feed
        if (overlayVisible("achievements")) renderAchievements();
        if (changed && !overlayVisible("achievements")) markOverlayUnread("achievements", true);
    }

    function fmtAchvDate(epoch) {
        var d = new Date(Number(epoch) * 1000);
        if (isNaN(d.getTime()) || !Number(epoch)) return "";
        return d.getFullYear() + "-"
            + ("0" + (d.getMonth() + 1)).slice(-2) + "-"
            + ("0" + d.getDate()).slice(-2);
    }

    function achvRewardChips(rewards) {
        return (rewards || []).map(function (r) {
            var t = "";
            if (r.kind === "essence") t = Number(r.amount || 0).toLocaleString() + " Essence";
            else if (r.kind === "item") t = "Memory: " + (r.name || "—");
            else if (r.kind === "title") t = "Title: " + (r.name || "—");
            else return null;
            return el("span", { class: "achv-reward", text: t });
        }).filter(Boolean);
    }

    // Grouped ("AccountGrouped") achievements: each group is a bundle one
    // character must satisfy whole, and every group must be satisfied — so
    // groups render as separate chip lines, never as alternatives.
    function achvCriteriaLines(crits) {
        var grouped = crits.some(function (c) { return c.group != null; });
        var chip = function (c) {
            return el("span", { class: "achv-crit" + (c.met ? " met" : ""), text: c.label || "—" });
        };
        if (!grouped) return [el("div", { class: "achv-crits" }, crits.map(chip))];
        var lines = [], byGroup = {}, order = [];
        crits.forEach(function (c) {
            var g = c.group == null ? 0 : c.group;
            if (!byGroup[g]) { byGroup[g] = []; order.push(g); }
            byGroup[g].push(c);
        });
        order.forEach(function (g) {
            lines.push(el("div", { class: "achv-crits" }, byGroup[g].map(chip)));
        });
        return lines;
    }

    function achvRow(a) {
        var done = !!a.done;
        var row = el("div", { class: "achv-row" + (done ? " done" : "") });
        row.appendChild(el("div", { class: "achv-row-h" }, [
            el("span", { class: "achv-mk", text: done ? "✓" : "○" }),
            el("span", { class: "achv-name", text: a.name || "—" }),
            a.hidden ? el("span", { class: "achv-badge", text: "Hidden" }) : null,
            el("span", { class: "achv-pts", text: (Number(a.points) || 0) + " pts" })
        ]));
        if (done) {
            var when = fmtAchvDate(a.date);
            row.appendChild(el("div", { class: "achv-sub", text:
                "Completed" + (when ? " " + when : "") + (a.by ? " by " + a.by : "") }));
        } else {
            if (a.desc) row.appendChild(el("div", { class: "achv-sub", text: a.desc }));
            var crits = a.criteria || [];
            if (crits.length) achvCriteriaLines(crits).forEach(function (line) { row.appendChild(line); });
        }
        var rewards = achvRewardChips(a.rewards);
        if (rewards.length) row.appendChild(el("div", { class: "achv-rewards" }, rewards));
        return row;
    }

    function renderAchievements() {
        var host = dom.achievements;
        if (!host) return;
        var st = S.achievements;
        if (!st) {
            fill(host, el("div", { class: "panel-empty", text: "Achievements load when you enter the game." }));
            return;
        }
        var rows = st.rows || [];
        var earned = rows.filter(function (a) { return a.done; });
        var secs = [];

        secs.push(el("div", { class: "achv-head" }, [
            el("span", { class: "achv-points" }, [el("b", { text: String(st.points) }), " points"]),
            el("span", { class: "achv-count", text: earned.length + " of " + rows.length + " earned" })
        ]));

        if (earned.length) {
            var latest = earned.slice()
                .sort(function (a, b) { return (Number(b.date) || 0) - (Number(a.date) || 0); })
                .slice(0, 3);
            secs.push(seasonSection("Latest", el("div", { class: "achv-latest" }, latest.map(function (a) {
                return el("div", { class: "achv-latest-row" }, [
                    el("span", { class: "achv-mk", text: "✓" }),
                    el("span", { class: "achv-name", text: a.name || "—" }),
                    el("span", { class: "achv-when", text:
                        fmtAchvDate(a.date) + (a.by ? " · " + a.by : "") })
                ]);
            }))));
        }

        var curKey = null, curList = null;
        rows.forEach(function (a) {
            var label = String(a.category || "General") + (a.sub ? " · " + a.sub : "");
            if (label !== curKey) {
                curKey = label;
                curList = el("div", { class: "achv-rows" });
                secs.push(seasonSection(label, curList));
            }
            curList.appendChild(achvRow(a));
        });

        if (!rows.length) secs.push(el("div", { class: "panel-empty", text: "No achievements are on the books yet." }));

        fill(host, secs);
    }

    function applyQuests(data) {
        var list = (data && data.quests) || [];
        var body = "";
        try { body = JSON.stringify(list); } catch (e) {}
        // Badge only on a *change* after the first snapshot — the login burst
        // shouldn't light the dot.
        var changed = lastQuestsBody !== null && body !== lastQuestsBody;
        lastQuestsBody = body;
        S.quests = list;
        ensureQuestCatalog();
        updateMicro();
        if (overlayVisible("quests")) renderQuests();
        renderQuestTracker();
        if (changed && !overlayVisible("quests")) markOverlayUnread("quests", true);
    }

    function ensureQuestCatalog() {
        if (questCatalog || questCatalogLoading || !questCfg.urls || !questCfg.authed) return;
        questCatalogLoading = true;
        fetch(questCfg.urls.catalog, { credentials: "same-origin" })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (data) {
                questCatalogLoading = false;
                if (!data || !Array.isArray(data.quests)) return;
                questCatalog = {};
                data.quests.forEach(function (q) { questCatalog[q.id] = q; });
                if (overlayVisible("quests")) renderQuests();
                renderQuestTracker();
            })
            .catch(function () { questCatalogLoading = false; });
    }

    function loadQuestTracked() {
        if (!questCfg.authed || !questCfg.urls) {
            try {
                var arr = JSON.parse(localStorage.getItem("ishar.questTracked"));
                if (Array.isArray(arr)) {
                    questTracked = arr.filter(function (v) { return typeof v === "number"; });
                }
            } catch (e) {}
            return;
        }
        fetch(questCfg.urls.tracked, { credentials: "same-origin" })
            .then(function (r) { return r.ok ? r.json() : null; })
            .then(function (data) {
                if (!data || !Array.isArray(data.tracked)) return;
                questTracked = data.tracked;
                if (data.max) questTrackMax = data.max;
                if (overlayVisible("quests")) renderQuests();
                renderQuestTracker();
            })
            .catch(function () {});
    }

    function toggleQuestTrack(id) {
        var on = !questTrackedOn(id);
        if (on && questTracked.length >= questTrackMax) return;
        // Optimistic flip; the account POST reconciles behind it.
        if (on) questTracked.push(id);
        else questTracked = questTracked.filter(function (v) { return v !== id; });
        if (overlayVisible("quests")) renderQuests();
        renderQuestTracker();
        if (!questCfg.authed || !questCfg.urls) {
            try { localStorage.setItem("ishar.questTracked", JSON.stringify(questTracked)); } catch (e) {}
            return;
        }
        fetch(questCfg.urls.track, {
            method: "POST", credentials: "same-origin",
            headers: { "Content-Type": "application/json", "X-CSRFToken": questCfg.csrf },
            body: JSON.stringify({ quest_id: id, on: on })
        }).then(function (r) { return r.ok ? r.json() : null; })
            .then(function (data) {
                if (!data || !Array.isArray(data.tracked)) return;
                questTracked = data.tracked;
                if (overlayVisible("quests")) renderQuests();
                renderQuestTracker();
            })
            .catch(function () {});
    }

    // Everything searchable about a quest, dynamic + catalog: name, status,
    // objective labels, description, intro, reward names — a superset of the
    // in-game `quest log <term>` fields.
    function questSearchText(q) {
        var parts = [q.name, q.status];
        (q.steps || []).forEach(function (s) { parts.push(s.label); });
        var cat = catalogOf(q.id);
        if (cat) {
            parts.push(cat.desc || "", cat.intro || "");
            (cat.steps || []).forEach(function (s) { parts.push(s.label); });
            (cat.rewards || []).forEach(function (r) { parts.push(r.name || ""); });
        }
        return parts.join("\n").toLowerCase();
    }

    function questStepRows(q) {
        var steps = q.steps || [];
        if (!steps.length) {
            // Non-active rows ride step-less on the feed; the catalog fills in.
            var cat = catalogOf(q.id);
            steps = (cat && cat.steps) || [];
        }
        return steps.map(function (s) {
            var done = s.done != null ? s.done : null;
            var complete = done != null && done >= s.need;
            return el("li", { class: "qst-step" + (complete ? " complete" : "") }, [
                el("span", { class: "qst-step-label", text: s.label }),
                el("span", {
                    class: "qst-step-count",
                    text: done != null ? done + "/" + s.need : "×" + s.need
                })
            ]);
        });
    }

    function renderQuests() {
        if (!dom.quests) return;
        var all = S.quests || [];
        var hadFocus = document.activeElement && document.activeElement.id === "qst-search";
        var caret = hadFocus ? document.activeElement.selectionStart : null;
        var prevScroll = dom.quests.querySelector(".ab-scroll");
        var savedTop = prevScroll ? prevScroll.scrollTop : 0;
        var kids = [];

        var search = el("input", {
            type: "text", class: "ab-search", id: "qst-search",
            placeholder: "Search quests…", autocomplete: "off", spellcheck: "false",
            value: questFilter.q
        });
        search.addEventListener("input", function () { questFilter.q = search.value; renderQuests(); });
        kids.push(el("div", { class: "ab-controls" }, [search]));

        var counts = { active: 0, done: 0, all: all.length };
        all.forEach(function (q) {
            if (questActive(q) || q.status === "Failed") counts.active++;
            if (questDone(q)) counts.done++;
        });
        var chips = el("div", { class: "ab-chips" });
        [["active", "Active"], ["done", "Completed"], ["all", "All"]].forEach(function (tc) {
            chips.appendChild(el("button", {
                type: "button", class: "ab-chip" + (questFilter.tab === tc[0] ? " on" : ""),
                "data-qtab": tc[0], text: tc[1] + " " + counts[tc[0]]
            }));
        });
        kids.push(chips);

        var q = questFilter.q.trim().toLowerCase();
        var rows = all.filter(function (row) {
            if (questFilter.tab === "active" && !(questActive(row) || row.status === "Failed")) return false;
            if (questFilter.tab === "done" && !questDone(row)) return false;
            if (q && questSearchText(row).indexOf(q) === -1) return false;
            return true;
        });
        // Tracked first (pin order), then Ready, then in progress, then alpha.
        var statusRank = function (row) {
            if (row.status === "Ready for Turn-In") return 0;
            if (row.status === "In Progress") return 1;
            if (row.status === "Failed") return 2;
            return 3;
        };
        rows.sort(function (a, b) {
            var ta = questTrackedOn(a.id) ? questTracked.indexOf(a.id) : 999;
            var tb = questTrackedOn(b.id) ? questTracked.indexOf(b.id) : 999;
            if (ta !== tb) return ta - tb;
            var ra = statusRank(a), rb = statusRank(b);
            if (ra !== rb) return ra - rb;
            return String(a.name).localeCompare(String(b.name));
        });

        var scroller = el("div", { class: "ab-scroll" });
        if (!rows.length) {
            scroller.appendChild(el("div", {
                class: "panel-empty",
                text: !all.length ? "—" : "No quests match."
            }));
        } else {
            var ul = el("ul", { class: "qst-list" });
            rows.forEach(function (row) {
                var tracked = questTrackedOn(row.id);
                var open = !!questExpanded[row.id];
                var li = el("li", { class: "qst-row " + questStatusClass(row) + (open ? " open" : "") });
                var head = el("div", { class: "qst-head", "data-qrow": row.id }, [
                    el("span", { class: "qst-name", text: row.name }),
                    el("span", { class: "qst-right" }, [
                        el("span", { class: "qst-status", text: questStatusLabel(row) }),
                        questActive(row) ? el("button", {
                            type: "button",
                            class: "ab-star" + (tracked ? " on" : ""),
                            "data-qtrack": row.id,
                            "aria-label": tracked ? "Untrack quest" : "Track quest",
                            title: tracked ? "Untrack quest"
                                : (questTracked.length >= questTrackMax
                                    ? "Track limit reached (" + questTrackMax + ")" : "Track quest"),
                            text: tracked ? "★" : "☆"
                        }) : null
                    ])
                ]);
                li.appendChild(head);
                if (open) {
                    var cat = catalogOf(row.id);
                    var detail = [];
                    if (cat && cat.desc) detail.push(el("p", { class: "qst-desc", text: cat.desc }));
                    var stepRows = questStepRows(row);
                    if (stepRows.length) detail.push(el("ul", { class: "qst-steps" }, stepRows));
                    if (cat && (cat.rewards || []).length) {
                        detail.push(el("div", { class: "qst-rewards" },
                            [el("span", { class: "qst-h", text: "Rewards: " })].concat(
                                cat.rewards.map(function (r, i) {
                                    return el("span", { class: "qst-reward", text: (i ? ", " : "") + r.name });
                                })
                            )));
                    }
                    if (cat && cat.min_level) {
                        detail.push(el("div", { class: "qst-meta", text: "Level " + cat.min_level + "+"
                            + (cat.repeatable ? " · repeatable" : "") }));
                    }
                    detail.push(el("div", { class: "qst-meta qst-cmd", text: "quest " + row.id + " info" }));
                    li.appendChild(el("div", { class: "qst-detail" }, detail));
                }
                ul.appendChild(li);
            });
            scroller.appendChild(ul);
        }
        kids.push(scroller);
        fill(dom.quests, kids);
        scroller.scrollTop = savedTop;
        if (hadFocus) {
            var again = document.getElementById("qst-search");
            if (again) { again.focus(); if (caret != null) again.setSelectionRange(caret, caret); }
        }
    }

    // The tracked-objectives tracker: a glanceable, collapsible surface over
    // the terminal's top-right that live-updates as Char.Quests re-fires —
    // the sanctioned exception to "nothing persistent over the terminal"
    // (docs/design/decisions.md, tracked-objectives amendment).
    var questTrackerCollapsed = null;   // resolved lazily: phones start collapsed
    function trackerCollapsedNow() {
        if (questTrackerCollapsed == null) {
            try {
                var v = localStorage.getItem("ishar.questTrackerCollapsed");
                questTrackerCollapsed = v != null ? v === "1" : mqMobile.matches;
            } catch (e) { questTrackerCollapsed = mqMobile.matches; }
        }
        return questTrackerCollapsed;
    }
    function setTrackerCollapsed(on) {
        questTrackerCollapsed = !!on;
        try { localStorage.setItem("ishar.questTrackerCollapsed", on ? "1" : "0"); } catch (e) {}
        renderQuestTracker();
    }
    function renderQuestTracker() {
        var box = dom.questTracker;
        if (!box) return;
        var rows = (S.quests || []).filter(function (q) {
            return questTrackedOn(q.id) && questActive(q);
        });
        rows.sort(function (a, b) { return questTracked.indexOf(a.id) - questTracked.indexOf(b.id); });
        if (!hudOn || !rows.length) { box.hidden = true; return; }
        box.hidden = false;
        var collapsed = trackerCollapsedNow();
        box.classList.toggle("collapsed", collapsed);
        var ready = rows.filter(function (q) { return q.status === "Ready for Turn-In"; }).length;
        var kids = [el("button", {
            type: "button", class: "qtr-head", "data-qtracker": "1",
            "aria-expanded": collapsed ? "false" : "true",
            title: collapsed ? "Expand objectives" : "Collapse objectives"
        }, [
            el("span", { class: "qtr-title", text: "Objectives" }),
            el("span", { class: "qtr-count" + (ready ? " ready" : ""), text: ready ? rows.length + " · " + ready + " ready" : String(rows.length) }),
            el("span", { class: "qtr-caret", text: collapsed ? "▸" : "▾" })
        ])];
        if (!collapsed) {
            rows.forEach(function (q) {
                var body = [el("div", { class: "qtr-name " + questStatusClass(q), text: q.name })];
                if (q.status === "Ready for Turn-In") {
                    body.push(el("div", { class: "qtr-step complete", text: "Ready for turn-in" }));
                } else {
                    (q.steps || []).forEach(function (s) {
                        var complete = s.done >= s.need;
                        body.push(el("div", { class: "qtr-step" + (complete ? " complete" : "") }, [
                            el("span", { class: "qtr-step-label", text: s.label }),
                            el("span", { class: "qtr-step-count", text: s.done + "/" + s.need })
                        ]));
                    });
                }
                kids.push(el("div", { class: "qtr-quest" }, body));
            });
        }
        fill(box, kids);
    }

    // ------------------------------------------------------------------
    // Context / action menu (works with mouse + touch)
    // ------------------------------------------------------------------
    // Single guarded exit for every game command a widget builds — strips
    // control chars / newlines so a keyword or server handle can never smuggle
    // a second command onto the line.
    function sendCmd(c) { c = safeCmd(c); if (c) api.send(c); }

    var menuOpen = false;
    var menuAnchorEl = null;   // the element the open menu was anchored to
    function closeMenu() {
        if (!menuOpen) return;
        menuOpen = false;
        menuAnchorEl = null;
        dom.menu.hidden = true;
        dom.menu.classList.remove("menu-picker");
        while (dom.menu.firstChild) dom.menu.removeChild(dom.menu.firstChild);
    }
    // The icon picker: a grouped grid of the curated game-icons, plus "Auto"
    // (clear the override). Reuses the menu container with a wider grid layout.
    function openIconPicker(s, anchor) {
        closeMenu();
        var key = slotKeyOf(s);
        var kids = [el("div", { class: "menu-title", text: "Icon · " + s.name })];
        var autoBtn = el("button", { type: "button", class: "picker-auto" + (iconOverrides[key] ? "" : " on"), title: "Use the automatic icon" }, [
            iconSvg(standardIcon(s), "gi"), el("span", { text: "Auto" })
        ]);
        autoBtn.addEventListener("click", function () { setIcon(s.name, null); closeMenu(); });
        kids.push(autoBtn);
        ICON_PALETTE.forEach(function (group) {
            kids.push(el("div", { class: "picker-group", text: group[0] }));
            var grid = el("div", { class: "picker-grid" });
            group[1].forEach(function (nm) {
                var b = el("button", {
                    type: "button", class: "picker-icon" + (iconOverrides[key] === nm ? " on" : ""),
                    title: nm, "aria-label": nm
                }, [iconSvg(nm, "gi")]);
                b.addEventListener("click", function () { setIcon(s.name, nm); closeMenu(); });
                grid.appendChild(b);
            });
            kids.push(grid);
        });
        dom.menu.classList.add("menu-picker");
        fill(dom.menu, kids);
        dom.menu.hidden = false;
        menuOpen = true;
        positionMenu(anchor);
    }
    // actions: [{label, cmd|prefill|fn, danger, tier, disabled, confirm}].
    // Anchored near `anchor`. `disabled` renders an inert greyed row — used
    // for actions that exist but the player can't take yet (harvest rank
    // gates), so the requirement is visible instead of the action silently
    // missing. `confirm` arms on the first tap ("Confirm: X") and fires on
    // the second — destructive staff actions (bolt, trans, purge) never go
    // off a single stray tap; reopening the menu disarms.
    function openMenu(title, actions, anchor) {
        closeMenu();
        hideTip();
        actions = actions.filter(Boolean);
        if (!actions.length) return;
        var kids = [el("div", { class: "menu-title", text: title })];
        actions.forEach(function (a) {
            // No data-cmd/data-prefill here on purpose: the delegated app-click
            // handler would fire the command a *second* time. The onclick owns
            // the action outright.
            kids.push(el("button", {
                type: "button",
                class: "menu-item" + (a.danger ? " danger" : "") + (a.tier ? " tier-" + a.tier : "") + (a.disabled ? " disabled" : ""),
                disabled: a.disabled ? true : null,
                text: a.label,
                onclick: function () {
                    if (a.disabled) return;
                    if (a.confirm && !this._armed) {
                        this._armed = true;
                        this.textContent = "Confirm: " + a.label;
                        this.classList.add("armed");
                        return;
                    }
                    // Close BEFORE running the action: an fn may open its own
                    // surface (icon picker, a confirm submenu) and a
                    // close-after would immediately dismiss it.
                    closeMenu();
                    if (a.fn) a.fn();
                    else if (a.prefill != null) api.prefill(a.prefill);
                    else if (a.cmd) sendCmd(a.cmd);
                    // `keep`: informational rows shouldn't throw away the
                    // phone sheet the menu was opened from.
                    if (!a.keep && sheetName && mqMobile.matches) setSheet(null);
                }
            }));
        });
        fill(dom.menu, kids);
        dom.menu.hidden = false;
        menuOpen = true;
        menuAnchorEl = anchor || null;
        positionMenu(anchor);
    }
    function positionMenu(anchor) {
        var m = dom.menu;
        m.style.left = "0px"; m.style.top = "0px";
        var mw = m.offsetWidth, mh = m.offsetHeight;
        var vw = window.innerWidth, vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
        var x, y;
        if (anchor && anchor.getBoundingClientRect) {
            var r = anchor.getBoundingClientRect();
            x = Math.min(r.left, vw - mw - 8);
            y = r.bottom + 4;
            if (y + mh > vh - 8) y = Math.max(8, r.top - mh - 4);
        } else {
            x = (vw - mw) / 2; y = (vh - mh) / 2;
        }
        m.style.left = Math.max(8, x) + "px";
        m.style.top = Math.max(8, y) + "px";
    }

    // Person-target spells to offer as one-off casts AT a specific occupant —
    // independent of the default ⚔/✚ targets. Filtered by disposition: an
    // allied (friendly) target only gets beneficial (defensive) spells, everyone
    // else only offensive ones. Bar spells first (keeps it your curated set),
    // else usable ones.
    function occupantCastActions(o, max) {
        var want = o.hostile_hint === "friendly" ? "defensive" : "offensive";
        var spells = (S.skills || []).filter(function (s) {
            return s.type === "spell" && s.target_type === want;
        });
        var onbar = spells.filter(function (s) { return onBar(slotKeyOf(s)); });
        var pick = onbar.length ? onbar : spells.filter(function (s) { return !abilityBlock(s); });
        return pick.slice(0, max || 6).map(function (s) {
            return { label: "Cast " + s.name, cmd: "cast '" + nameOf(s.name) + "' " + o.handle };
        });
    }

    function occupantActions(o) {
        if (!o) return [];
        var acts = [];
        var friendly = o.hostile_hint === "friendly";
        acts.push({ label: "Look", cmd: "look " + o.handle });
        if (o.is_dead) return acts;   // slain — nothing else round-trips
        acts.push({ label: "Consider", cmd: "consider " + o.handle });
        // State-contingent verbs FIRST — they exist because of the target's
        // current posture, so they outrank the evergreen casts. They key off
        // the relationship fields, NOT the friendly hint: a player following
        // you while un-grouped reads "neutral" but is exactly who yank is
        // for. The game re-validates everything.
        if (occSleeping(o) && (friendly || o.is_my_follower)) {
            acts.push({ label: "Wake", cmd: "wake " + o.handle });
        }
        if (o.is_my_follower && occSeated(o)) {
            acts.push({ label: "Yank to feet", cmd: "yank " + o.handle });
        }
        // Posture orders for a loyal follower — only ones that change
        // anything, and none while it sleeps (can't hear you; Wake first).
        if (o.is_loyal_follower && !occSleeping(o)) {
            ["stand", "rest", "sleep"].forEach(function (p) {
                var current = posLower(o) === (p === "stand" ? "standing" : p === "rest" ? "resting" : "sleeping");
                if (!current) acts.push({ label: "Order: " + p, cmd: "order " + o.handle + " " + p });
            });
        }
        // Cast a chosen spell straight at THIS occupant (not the default
        // target). Capped tighter on allies, whose menus carry state verbs.
        occupantCastActions(o, friendly ? 4 : 6).forEach(function (a) { acts.push(a); });
        if (!friendly) {
            acts.push({ label: "Attack", cmd: "kill " + o.handle, danger: true });
            // Sic your loyal followers on it. Bare keyword, not the handle:
            // each follower resolves ordinals from its OWN perspective, so a
            // viewer-relative "2.thug" could hit the wrong one for them —
            // and with duplicate keywords in the room, say so on the label.
            if (anyLoyalFollowerHere()) {
                var kw = firstWord(o.keyword);
                var dupes = (S.occupants || []).some(function (x) {
                    return x !== o && !x.is_dead && x.hostile_hint !== "friendly"
                        && firstWord(x.keyword).toLowerCase() === kw.toLowerCase();
                });
                acts.push({ label: dupes ? "Order attack (any " + kw + ")" : "Order attack",
                            cmd: "order followers kill " + kw, danger: true });
            }
        }
        if (adminCap("stat")) acts.push({ label: "Inspect", cmd: "stat " + o.handle });
        if (!o.is_player) {
            // Only actual vendors get a list action (is_shopkeeper = the mob
            // handles the `list` command, per Room.Occupants).
            if (o.is_shopkeeper) acts.push({ label: "List wares", cmd: "list " + firstWord(o.keyword) });
        } else {
            var nm = firstWord(o.keyword);
            acts.push({ label: "Tell…", prefill: "tell " + nm + " " });
            acts.push({ label: "Follow", cmd: "follow " + nm });
            acts.push({ label: "Group", cmd: "group " + nm });
        }
        acts.push({ label: (S.tgtHostile && S.tgtHostile.handle === o.handle ? "✓ " : "") + "Target ⚔ (offensive)", fn: function () { setTarget("tgtHostile", o); } });
        acts.push({ label: (S.tgtFriendly && S.tgtFriendly.handle === o.handle ? "✓ " : "") + "Target ✚ (beneficial)", fn: function () { setTarget("tgtFriendly", o); } });
        if (friendly) {
            // Attack on an ally stays possible (PK duels, charm gone wrong)
            // but dead last — never adjacent to Wake/Yank/heals a shaky
            // thumb is aiming for.
            acts.push({ label: "Attack", cmd: "kill " + o.handle, danger: true });
        }
        return acts;
    }

    // Actions for a ground object (Room.Contents item). Commands target the
    // server-computed handle so duplicates ("2.corpse.rat") resolve to the
    // exact instance; the server re-validates everything.
    function groundItemActions(it) {
        var h = groundTarget(it);
        var acts = [{ label: "Look", cmd: "look " + h }];
        var isContainer = it.type === "container";
        var hasContents = !!(it.contents && it.contents.length);
        if (it.is_corpse) {
            if (hasContents) acts.push({ label: "Loot all", cmd: "get all from " + h });
            if (it.harvest) acts.push(harvestAction(it.harvest, h));
        } else if (isContainer) {
            // Offer Open/Close on any closeable container, locked included: a
            // locked coffer is closed, so this reads "Open" and the game
            // refuses it server-side ("It's locked.") — surfacing the verb the
            // player would reach for beats a dead "Locked" row that offers no
            // way to try. Mirrors the inventory container menu.
            if (it.closeable) {
                acts.push(it.closed ? { label: "Open", cmd: "open " + h } : { label: "Close", cmd: "close " + h });
            }
            if (!it.closed && hasContents) acts.push({ label: "Get all from", cmd: "get all from " + h });
        }
        // no_take = scenery ("You can't seem to budge...") — omit dead verbs.
        if (!it.no_take && !it.is_corpse) acts.push({ label: "Get", cmd: "get " + h });
        if (it.is_corpse) {
            // Sacrifice lives HERE and only here (the command takes a corpse
            // on the ground, never a carried item) — last and danger-styled.
            // No confirm, matching the game: sacrificing spills any contents
            // onto the ground and consumes only the corpse itself, so a
            // mis-tap costs nothing but the body.
            acts.push({ label: "Sacrifice", cmd: "sacrifice " + h, danger: true });
        }
        return acts;
    }
    function harvestAction(hv, target) {
        var hs = harvestStanding(hv);
        if (hs.untrained) {
            return { label: "Harvest — requires " + (hv.profession || "training"), disabled: true };
        }
        if (!hs.ok) return { label: "Harvest (r" + hs.req + ") — rank too low", disabled: true };
        return { label: "Harvest (r" + hs.req + ")", cmd: "harvest " + target, tier: hs.tier || undefined };
    }
    function groundContentActions(ds) {
        return [
            { label: "Get", cmd: "get " + ds.target + " from " + ds.container }
        ];
    }
    function nodeActions(n) {
        var t = nodeTarget(n);
        return [
            { label: "Look", cmd: "look " + t },
            harvestAction(n, t)
        ];
    }

    // The pin/unpin menu entry for a consumable row (null if the item can't be
    // pinned). Mirrors the inline ☆/★ chip; both route through togglePin.
    function pinAction(ds) {
        if (!PIN_TYPES[ds.otype] || !TYPE_VERB[ds.otype]) return null;
        var pinned = itemSlotIndex(ds.vnum, TYPE_VERB[ds.otype] + " " + ds.target) !== -1;
        return { label: pinned ? "★ Unpin from bar" : "☆ Pin to bar", fn: function () { togglePin(ds); } };
    }
    function itemActions(ds) {
        var t = ds.target, name = ds.name || t, otype = ds.otype, kind = ds.kind, container = ds.container;
        var acts = [{ label: "Examine", cmd: "examine " + t }];
        if (kind === "content") {
            acts.push({ label: "Get", cmd: "get " + t + " from " + container });
            var pc = pinAction(ds); if (pc) acts.push(pc);
            return acts;
        }
        if (otype === "container") {
            if (ds.closeable) acts.push(ds.closed ? { label: "Open", cmd: "open " + t } : { label: "Close", cmd: "close " + t });
            if (!ds.closed) acts.push({ label: "Get all from", cmd: "get all from " + t });
        } else {
            var verb = TYPE_VERB[otype];
            if (verb) acts.push({ label: TYPE_VERB_LABEL[verb], cmd: verb + " " + t });
            if (kind !== "equip") { var pa = pinAction(ds); if (pa) acts.push(pa); }
        }
        if (kind === "equip") {
            acts.push({ label: "Remove", cmd: "remove " + t });
        } else {
            // Put into any open, carried container.
            openContainers().forEach(function (c) {
                if (c.target !== t) acts.push({ label: "Put in " + c.shortName, cmd: "put " + t + " into " + c.target });
            });
            // Profession context: enchanters see the disenchant path with the
            // item's rank requirement, colored by the standard difficulty
            // buckets (docs/gmcp_feeds.md). The game re-validates the rank.
            var ench = enchanterStanding();
            if (ench && ds.disen > 0 && kind !== "content") {
                acts.push({
                    label: "Disenchant (r" + ds.disen + ")",
                    cmd: "disenchant " + t,
                    tier: profTier(ds.disen - (Number(ench.rank) || 0))
                });
            }
            // No Sacrifice here: the command only accepts a corpse on the
            // ground, so it lives on the Room panel's corpse menu instead.
            acts.push({ label: "Drop", cmd: "drop " + t });
        }
        if (adminCap("stat")) acts.push({ label: "Inspect", cmd: "stat " + t });
        return acts;
    }
    function openContainers() {
        var out = [];
        function scan(list) {
            (list || []).forEach(function (it) {
                if (it.type === "container" && !it.closed) {
                    out.push({ target: targetOf(it.keywords || it.name), shortName: (String(it.name).split(/\s+/).pop() || "bag").slice(0, 10) });
                }
            });
        }
        if (S.inventory) scan(S.inventory.items);
        scan(S.equipment);
        return out;
    }
    function componentActions(ds) {
        return [
            { label: "Withdraw from pouch", cmd: "get " + ds.target + " pouch" },
            { label: "Deposit to pouch", cmd: "put " + ds.target + " pouch" },
            { label: "Examine", cmd: "examine " + ds.target }
        ];
    }
    function abilityActions(s, anchor) {
        if (!s) return [];
        var key = slotKeyOf(s);
        var idx = slotIndexOf(key);
        var pinned = idx !== -1;
        var acts = [];
        var cmd = abilityCommand(s);
        if (cmd) acts.push({ label: s.type === "spell" ? "Cast" : "Use", fn: function () { sendCmd(cmd); } });
        acts.push({ label: pinned ? "★ Remove from bar" : "☆ Add to bar", fn: function () { toggleSlot(s.name); } });
        // Nudge along the bar (only meaningful once it's on the bar).
        if (pinned) {
            if (idx % SLOTS_PER_PAGE > 0) acts.push({ label: "Move ◄ left", fn: function () { moveSlot(idx, -1); } });
            if (idx % SLOTS_PER_PAGE < SLOTS_PER_PAGE - 1 && idx + 1 < SLOT_MAX) acts.push({ label: "Move ► right", fn: function () { moveSlot(idx, 1); } });
        }
        acts.push({ label: "Choose icon…", fn: function () { openIconPicker(s, anchor); } });
        if (iconOverrides[key]) acts.push({ label: "Reset icon", fn: function () { setIcon(s.name, null); } });
        acts.push({ label: "Look up", cmd: "skill search " + nameOf(s.name) });
        return acts;
    }
    // Assign an ability to a specific slot index (used by empty-slot menus).
    function slotAssignActions(idx) {
        var usable = (S.skills || []).filter(function (s) { return s.type === "spell" || s.type === "skill"; });
        // Bar spells/skills first would be redundant here; offer usable ones,
        // alphabetical, capped so the menu stays tap-sized.
        usable.sort(function (a, b) {
            var ba = abilityBlock(a) ? 1 : 0, bb = abilityBlock(b) ? 1 : 0;
            if (ba !== bb) return ba - bb;
            return String(a.name).localeCompare(String(b.name));
        });
        return usable.slice(0, 12).map(function (s) {
            return { label: s.name, fn: function () { assignSlot(idx, slotKeyOf(s)); } };
        });
    }
    // Right-click / long-press menu for a pinned item slot on the bar.
    function itemSlotActions(idx, v) {
        var acts = [{ label: TYPE_VERB_LABEL[TYPE_VERB[v.otype]] || "Use", cmd: v.cmd }];
        acts.push({ label: "★ Unpin from bar", fn: function () { clearSlot(idx); } });
        if (idx % SLOTS_PER_PAGE > 0) acts.push({ label: "Move ◄ left", fn: function () { moveSlot(idx, -1); } });
        if (idx % SLOTS_PER_PAGE < SLOTS_PER_PAGE - 1 && idx + 1 < SLOT_MAX) acts.push({ label: "Move ► right", fn: function () { moveSlot(idx, 1); } });
        return acts;
    }

    // ------------------------------------------------------------------
    // Interaction (delegated)
    // ------------------------------------------------------------------
    function onAppClick(e) {
        // 1) Collapse toggles.
        var col = e.target.closest("[data-collapse]");
        if (col && dom.app.contains(col)) {
            var key = col.getAttribute("data-collapse");
            collapsed[key] = !collapsed[key];
            saveSet("ishar.collapsed", collapsed);
            rerenderPanel(key);
            e.preventDefault();
            return;
        }
        // 1b) Container expand carets — checked before the row's own action
        // menu so a tap on the caret only toggles its contents.
        var exp = e.target.closest("[data-expand]");
        if (exp && dom.app.contains(exp)) {
            var ekey = exp.getAttribute("data-expand");
            if (expanded[ekey]) delete expanded[ekey]; else expanded[ekey] = true;
            saveSet("ishar.itemsExpanded", expanded);
            renderEquipment();
            renderInventory();
            renderOccupants();   // ground containers expand in the Room panel
            api.onLayoutChange();
            e.preventDefault();
            return;
        }

        // 2) Action-bar page toggle.
        var pager = e.target.closest("[data-pager]");
        if (pager && dom.app.contains(pager)) { flipHotbarPage(); return; }

        // 2a) Lock toggle.
        var lockBtn = e.target.closest("[data-lock]");
        if (lockBtn && dom.app.contains(lockBtn)) { toggleBarLock(); return; }

        // 2a2) Attack cluster + the vitals ⚔ chip: fire, cycle, or clear.
        var act = e.target.closest("[data-act]");
        if (act && dom.app.contains(act)) {
            var an = act.getAttribute("data-act");
            if (an === "attack") { fireAttack(); return; }
            if (an === "order-followers") { orderFollowersAttack(); return; }
            if (an === "cycle-target") { cycleTarget(1); return; }
            if (an === "clear-target") { clearTarget(); return; }
            if (an === "cycle-friend") { cycleFriend(1); return; }
            if (an === "pad-named") { openNamedExits(act); return; }
            if (an === "bar-setup") { toggleOverlay("abilities"); return; }
        }
        var tile = e.target.closest(".more-tile[data-panel]");
        if (tile && dom.app.contains(tile)) { setSheet(tile.getAttribute("data-panel")); return; }

        // 2b) Edit mode (unlocked): a tap on a slot rearranges instead of firing —
        // pick a slot, then tap where it should go. Prevents accidental casts.
        if (!barLocked) {
            var editSlot = e.target.closest(".skill[data-slot]");
            if (editSlot && dom.hotbar.contains(editSlot)) { pickOrPlace(Number(editSlot.getAttribute("data-slot"))); return; }
        }

        // 2d) Ability chip filters + bar-pin star.
        var chip = e.target.closest("[data-abtype],[data-abusable]");
        if (chip && dom.app.contains(chip)) {
            if (chip.hasAttribute("data-abtype")) abilityFilter.type = chip.getAttribute("data-abtype");
            else abilityFilter.usableOnly = !abilityFilter.usableOnly;
            persistAbilityFilter();
            renderAbilities();
            return;
        }
        var star = e.target.closest("[data-bar]");
        if (star && dom.app.contains(star)) { toggleSlot(star.getAttribute("data-bar")); return; }

        // 2d1b) Zones panel live/unlive filter chips.
        var znchip = e.target.closest("[data-znlive]");
        if (znchip && dom.app.contains(znchip)) {
            zoneFilter.unlive = znchip.getAttribute("data-znlive") === "unlive";
            renderZones();
            return;
        }

        // 2d2) Quest Log: filter chips, track stars, row expand; plus the
        // objectives tracker's collapse toggle (it lives outside #hud-overlay
        // but inside #connect-app, so the same delegation reaches it).
        var qchip = e.target.closest("[data-qtab]");
        if (qchip && dom.app.contains(qchip)) {
            questFilter.tab = qchip.getAttribute("data-qtab");
            try { localStorage.setItem("ishar.questFilter", questFilter.tab); } catch (x) {}
            renderQuests();
            return;
        }
        var qstar = e.target.closest("[data-qtrack]");
        if (qstar && dom.app.contains(qstar)) {
            toggleQuestTrack(Number(qstar.getAttribute("data-qtrack")));
            return;
        }
        var qrow = e.target.closest("[data-qrow]");
        if (qrow && dom.app.contains(qrow)) {
            var qid = Number(qrow.getAttribute("data-qrow"));
            if (questExpanded[qid]) delete questExpanded[qid]; else questExpanded[qid] = true;
            renderQuests();
            return;
        }
        var qtr = e.target.closest("[data-qtracker]");
        if (qtr && dom.app.contains(qtr)) {
            setTrackerCollapsed(!trackerCollapsedNow());
            return;
        }

        // 2e) Inline pin chip on a consumable row (Bags / worn-container contents).
        var pinChip = e.target.closest("[data-pin]");
        if (pinChip && dom.app.contains(pinChip)) {
            var pinRow = pinChip.closest('[data-menu="item"]');
            if (pinRow) togglePin(readDataset(pinRow));
            e.preventDefault();
            return;
        }

        // 2f) Item-slot fire (locked): a tap uses the pinned consumable. Unlocked,
        // step 2b already claimed the slot for rearrange.
        var itemSlot = e.target.closest(".skill[data-item-slot]");
        if (itemSlot && dom.hotbar.contains(itemSlot)) {
            var isv = slots[Number(itemSlot.getAttribute("data-slot"))];
            if (isItemSlot(isv)) {
                if (!itemSlot.classList.contains("off")) { sendCmd(isv.cmd); flashSlot(itemSlot); }
                return;
            }
        }

        // 3) Ability cast (hotbar button or abilities row) — not the star.
        var ab = e.target.closest("[data-ability]");
        if (ab && dom.app.contains(ab) && !e.target.closest("[data-bar]") && !e.target.closest(".row-more")) {
            var s = skillById(ab.getAttribute("data-ability"));
            if (s) {
                if (abilityBlock(s) && ab.classList.contains("skill")) return;   // hotbar: inert when blocked
                var acmd = abilityCommand(s);
                if (acmd) { sendCmd(acmd); return; }
                // Not invocable (passive/craft/enchant): fall through to the
                // context menu below rather than firing a dead command.
            } else {
                return;
            }
        }

        // 4) Context-menu openers (row body or its ⋯ button).
        var more = e.target.closest(".row-more");
        var menuHost = e.target.closest("[data-menu]");
        if (menuHost && dom.app.contains(menuHost)) {
            var anchor = more || menuHost;
            openHostMenu(menuHost, anchor);
            e.preventDefault();
            return;
        }

        // 4b) Two-tap confirm buttons outside menus (admin panel): first tap
        // arms in place, second fires. A re-render (fresh state push after
        // the command) naturally disarms.
        var cfm = e.target.closest("[data-confirm-cmd]");
        if (cfm && dom.app.contains(cfm)) {
            if (!cfm._armed) {
                cfm._armed = true;
                cfm.classList.add("armed");
                cfm.textContent = "Confirm: " + cfm.textContent;
            } else {
                sendCmd(cfm.getAttribute("data-confirm-cmd"));
                cfm._armed = false;
                cfm.classList.remove("armed");
                cfm.textContent = cfm.textContent.replace(/^Confirm: /, "");
            }
            return;
        }

        // 5) Plain data-cmd / data-prefill (exits, group buttons, header List…).
        var t = e.target.closest("[data-cmd],[data-prefill]");
        if (!t || !dom.app.contains(t)) return;
        var fromSheet = sheetName && dom.sheetBody && dom.sheetBody.contains(t);
        if (t.hasAttribute("data-prefill") && t.getAttribute("data-prefill")) {
            api.prefill(t.getAttribute("data-prefill"));
            if (fromSheet) setSheet(null);
            return;
        }
        var cmd = safeCmd(t.getAttribute("data-cmd"));
        if (cmd) { api.send(cmd); if (fromSheet) setSheet(null); }
    }

    function openHostMenu(host, anchor) {
        var kind = host.getAttribute("data-menu");
        if (kind === "occupant") {
            var o = (S.occupants || [])[Number(host.getAttribute("data-idx"))];
            if (o) openMenu(stripColor(o.short_desc || o.keyword), occupantActions(o), anchor);
        } else if (kind === "item") {
            var ds = readDataset(host);
            openMenu(ds.name || ds.target, itemActions(ds), anchor);
        } else if (kind === "grounditem") {
            var gi = (S.roomItems || [])[Number(host.getAttribute("data-idx"))];
            if (gi) openMenu(stripColor(gi.name || ""), groundItemActions(gi), anchor);
        } else if (kind === "groundcontent") {
            var gds = readDataset(host);
            openMenu(gds.name || gds.target, groundContentActions(gds), anchor);
        } else if (kind === "node") {
            var nd = (S.roomNodes || [])[Number(host.getAttribute("data-idx"))];
            if (nd) openMenu(stripColor(nd.name || ""), nodeActions(nd), anchor);
        } else if (kind === "component") {
            var cds = readDataset(host);
            openMenu(cds.name || cds.target, componentActions(cds), anchor);
        } else if (kind === "ability") {
            var s2 = skillById(host.getAttribute("data-ability"));
            // On a bar slot the menu sits above the bar, so the live targets go
            // last — nearest the thumb that is holding the slot.
            if (s2) openMenu(s2.name, abilityActions(s2, anchor).concat(
                host.classList.contains("skill") ? slotTargetActions(s2) : []), anchor);
        } else if (kind === "slot") {
            var si = Number(host.getAttribute("data-slot"));
            openMenu("Slot " + slotLabel(si), slotAssignActions(si), anchor);
        } else if (kind === "itemslot") {
            var ii = Number(host.getAttribute("data-slot"));
            var iv = slots[ii];
            if (isItemSlot(iv)) openMenu(iv.name || iv.cmd, itemSlotActions(ii, iv), anchor);
        } else if (kind === "grp") {
            var gkind = host.getAttribute("data-gkind");
            var arr = gkind === "ally" ? (S.group && S.group.allies) : (S.group && S.group.members);
            var x = (arr || [])[Number(host.getAttribute("data-gidx"))];
            if (x) openMenu(stripColor(String(x.name || "")), groupRowActions(x, gkind), anchor);
        } else if (kind === "who") {
            var wn = host.getAttribute("data-who");
            if (wn && adminLevel() >= 21) {
                openMenu(wn, whoAdminActions(wn, whoExtraFor(wn)), anchor);
            }
        } else if (kind === "zone") {
            var zz = zoneById(Number(host.getAttribute("data-zid")));
            if (zz && adminLevel() >= 21) {
                openMenu("[" + zz.id + "] " + (zz.name || "unnamed"), zoneActions(zz), anchor);
            }
        }
    }
    function readDataset(host) {
        var vn = host.getAttribute("data-vnum");
        return {
            target: host.getAttribute("data-target") || "",
            name: host.getAttribute("data-name") || "",
            otype: host.getAttribute("data-otype") || "",
            kind: host.getAttribute("data-kind") || "item",
            vnum: (vn ? Number(vn) : null),
            container: host.getAttribute("data-container") || "",
            closeable: host.getAttribute("data-closeable") === "1",
            closed: host.getAttribute("data-closed") === "1",
            disen: Number(host.getAttribute("data-disen")) || 0
        };
    }
    // Right-click opens the same menu on desktop.
    function onAppContext(e) {
        var host = e.target.closest("[data-menu]");
        if (!host || !dom.app.contains(host)) return;
        e.preventDefault();
        if (hold.open) return;   // Android's long-press contextmenu: the hold already opened it
        openHostMenu(host, host);
    }

    // One-off casts from a bar slot at someone other than the default target:
    // the room's attackables for an offensive ability, in-room group members
    // (lowest health first) for a beneficial one.
    function slotTargetActions(s) {
        if (!s || (s.type !== "spell" && s.type !== "skill") || abilityBlock(s)) return [];
        var nm = nameOf(s.name);
        var base = s.type === "spell" ? "cast '" + nm + "'" : "action " + nm;
        if (s.target_type === "offensive") {
            return attackables().slice(0, 4).reverse().map(function (o) {
                return { label: "→ " + stripColor(o.short_desc || o.keyword), cmd: base + " " + o.handle };
            });
        }
        if (s.target_type !== "defensive") return [];
        var self = S.status ? firstWord(String(S.status.name || "")).toLowerCase() : "";
        return ((S.group && S.group.members) || []).filter(function (m) {
            return m.in_room !== false && firstWord(stripColor(String(m.name || ""))).toLowerCase() !== self;
        }).sort(function (a, b) { return grpSortKey(a) - grpSortKey(b); }).slice(0, 4).reverse().map(function (m) {
            var o = groupMemberOcc(m), name = stripColor(String(m.name || ""));
            return {
                label: "→ " + name + (m.hp_pct != null ? " · " + m.hp_pct + "%" : "") + (m.is_tank ? " · tank" : ""),
                cmd: base + " " + (o ? o.handle : firstWord(name))
            };
        });
    }

    // Hold a bar slot (touch): its menu opens under the thumb. Slide onto a
    // row and release to fire it in one motion, or lift and tap — the menu
    // stays open either way. A plain tap still fires the slot's default.
    var hold = { timer: null, btn: null, x: 0, y: 0, open: false, hot: null, swallow: false };
    function holdReset() {
        clearTimeout(hold.timer);
        hold.timer = null;
        if (hold.hot) hold.hot.classList.remove("hot");
        hold.hot = null; hold.open = false; hold.btn = null;
    }
    function wireSlotHold() {
        if (!dom.hotbar || !window.PointerEvent) return;
        dom.hotbar.addEventListener("pointerdown", function (e) {
            if (e.pointerType === "mouse" || !barLocked) return;
            var b = e.target.closest(".skill[data-menu]");
            if (!b) return;
            holdReset();
            hold.btn = b; hold.x = e.clientX; hold.y = e.clientY;
            hold.timer = setTimeout(function () {
                hold.timer = null;
                if (!hold.btn || !hold.btn.isConnected) return;
                openHostMenu(hold.btn, hold.btn);
                if (!menuOpen) return;
                hold.open = true; hold.swallow = true;
                if (navigator.vibrate) navigator.vibrate(8);
            }, 300);
        });
        dom.hotbar.addEventListener("pointermove", function (e) {
            if (hold.timer && Math.abs(e.clientX - hold.x) + Math.abs(e.clientY - hold.y) > 14) holdReset();
            if (!hold.open) return;
            var at = document.elementFromPoint(e.clientX, e.clientY);
            var item = at && at.closest ? at.closest(".menu-item") : null;
            if (item && (!dom.menu.contains(item) || item.disabled)) item = null;
            if (item === hold.hot) return;
            if (hold.hot) hold.hot.classList.remove("hot");
            hold.hot = item;
            if (item) item.classList.add("hot");
        });
        dom.hotbar.addEventListener("pointerup", function () {
            var held = hold.open, pick = held ? hold.hot : null;
            holdReset();
            hold.swallow = false;
            if (pick) pick.click();
            // Lifting on the slot itself leaves the menu up for a second tap;
            // the click that lift produces must not cast.
            hold.swallow = held;
            setTimeout(function () { hold.swallow = false; }, 400);
        });
        dom.hotbar.addEventListener("pointercancel", holdReset);
        dom.app.addEventListener("click", function (e) {
            if (!hold.swallow) return;
            hold.swallow = false;
            e.stopPropagation();
            e.preventDefault();
        }, true);
    }

    // Re-render just the panel that owns a collapse key. (Equipment and the
    // Character sheet are overlay apps now — no collapse header — so they're
    // absent here.)
    function rerenderPanel(key) {
        switch (key) {
            case "occupants": renderOccupants(); break;
            case "group": renderGroup(); break;
            case "inventory": case "components": renderInventory(); break;
            case "tracked": renderTracked(); break;
            case "chat": renderChat(); break;
            case "who": renderWho(); break;
            default: renderAll();
        }
        api.onLayoutChange();
    }

    // ------------------------------------------------------------------
    // Layout modes: panel placement, phone sheet, desktop columns
    // ------------------------------------------------------------------
    // Desktop homes are profile-aware: the admin profile docks Who in the
    // right column (the slot Tracked vacates); everything else keeps its
    // PANEL_HOME. Phones are unaffected — every panel lives in the sheet.
    function panelHome(name) {
        if (name === "who" && adminLevel() >= 21) return "hud-right";
        return PANEL_HOME[name];
    }
    function placePanels() {
        var mobile = mqMobile.matches;
        PANELS.forEach(function (n) {
            var p = document.getElementById("panel-" + n);
            if (!p) return;
            var home = mobile ? dom.sheetBody : document.getElementById(panelHome(n));
            if (home && p.parentNode !== home) home.appendChild(p);
        });
        if (!mobile && sheetName) setSheet(null);
        if (mobile && overlayName) setOverlay(null);
    }

    function setSheet(name) {
        overlayClosed(sheetName, name);
        sheetName = name;
        var app = overlayByKey(name);
        var title = app ? app.title : "";
        if (dom.sheet) dom.sheet.setAttribute("data-app", name || "");
        PANELS.forEach(function (n) {
            var p = document.getElementById("panel-" + n);
            if (p) p.classList.toggle("sheet-active", n === name);
            var b = dom.dock && dom.dock.querySelector('button[data-panel="' + n + '"]');
            if (b) {
                b.setAttribute("aria-pressed", n === name ? "true" : "false");
                // Overlay apps keep one name on both form factors ("Character",
                // not the dock's abbreviated "Char"); persistent panes fall back
                // to their dock label.
                if (n === name && !app) {
                    var l = b.querySelector("span");
                    title = l ? l.textContent : n;
                }
            }
        });
        var moreTab = dom.dock && dom.dock.querySelector('button[data-panel="more"]');
        if (moreTab) moreTab.setAttribute("aria-pressed", name && !inDock(name) || name === "more" ? "true" : "false");
        if (name === "tracked") title = "Tracked spells";
        if (dom.sheet) dom.sheet.hidden = !name;
        if (dom.sheetTitle) dom.sheetTitle.textContent = title;
        dom.app.classList.toggle("sheet-open", !!name);
        api.onLayoutChange();   // the sheet shares the column with the terminal
        if (name === "chat") { markChatUnread(false); chatPinned = true; if (dom.chatLog) dom.chatLog.scrollTop = dom.chatLog.scrollHeight; }
        // Overlay apps (abilities/who/gear/character/professions/map) render on
        // open and clear their unread dot — covers the abilities cooldown/mana
        // re-grey too, so no special-case is needed here.
        if (app) { app.render(); markOverlayUnread(name, false); }
    }
    // Chat is a persistent right-column pane on desktop (always visible while the
    // right column is open), a dock sheet on phones.
    function chatVisible() {
        if (!hudOn) return false;
        return mqMobile.matches ? sheetName === "chat" : !dom.app.classList.contains("r-closed");
    }
    function abilitiesVisible() { return overlayVisible("abilities"); }
    function markChatUnread(on) {
        var b = dom.dock && dom.dock.querySelector('button[data-panel="chat"]');
        if (b) b.classList.toggle("unread", !!on);
    }
    function setCol(side, open, persist) {
        dom.app.classList.toggle(side === "left" ? "l-closed" : "r-closed", !open);
        var btn = document.getElementById(side === "left" ? "col-left" : "col-right");
        if (btn) btn.setAttribute("aria-pressed", open ? "true" : "false");
        if (persist !== false) {
            try { localStorage.setItem(side === "left" ? "ishar.colL" : "ishar.colR", open ? "1" : "0"); } catch (e) {}
        }
        api.onLayoutChange();
    }
    function setHud(on, persist) {
        hudOn = on;
        if (!on && overlayName) setOverlay(null);   // no orphaned overlay behind a hidden HUD
        dom.app.classList.toggle("hud-on", on);
        dom.app.classList.toggle("hud-off", !on);
        var btn = document.getElementById("ui-toggle");
        if (btn) {
            btn.setAttribute("aria-pressed", on ? "true" : "false");
            var label = btn.querySelector(".ui-toggle-label") || btn;
            label.textContent = on ? (btn.getAttribute("data-label-on") || "Hide UI") : (btn.getAttribute("data-label-off") || "Show UI");
        }
        if (persist !== false) { try { localStorage.setItem("ishar.hud", on ? "1" : "0"); } catch (e) {} }
        renderQuestTracker();   // the objectives tracker hides with the HUD
        api.onLayoutChange();
    }
    function setConnected(on) {
        S.connected = !!on;
        renderVitals();
        updateAttack();
        if (mapMod) mapMod.onConnected(S.connected);
    }

    function restorePrefs() {
        var saved = null, colL = null, colR = null;
        try {
            saved = localStorage.getItem("ishar.hud");
            colL = localStorage.getItem("ishar.colL");
            colR = localStorage.getItem("ishar.colR");
        } catch (e) {}
        setHud(saved !== "0");
        setCol("left", colL != null ? colL === "1" : mqWide.matches, false);
        setCol("right", colR != null ? colR === "1" : true, false);
    }

    // ------------------------------------------------------------------
    // Lifecycle
    // ------------------------------------------------------------------
    function renderAll() {
        renderVitals(); renderSelfAffects(); renderRoom(); renderOccupants(); renderGroup();
        renderEquipment(); renderInventory(); renderTrain(); renderXp(); renderTracked();
        renderWho(); renderChat(); renderHotbar(); renderAbilities(); renderProfessions();
        renderAdminStrip();
        updateMicro(); updateAttack();
    }
    // Before a character is in play there is nothing for the deck to act on;
    // hud.css gives its space to the terminal (the login menus need it).
    function markPregame() {
        if (dom.app) dom.app.classList.toggle("pregame", !S.status && !S.vitals);
    }
    function reset() {
        S.vitals = null; S.status = null; S.time = null; S.room = null;
        S.equipment = []; S.inventory = null; S.train = null;
        S.affects = null; S.group = null; S.groupRaw = null; groupPendingSelf = false;
        S.who = null; S.occupants = [];
        S.roomItems = []; S.roomNodes = [];
        S.skills = []; S.cooldownExpiry = {}; S.cooldownTotal = {}; S.usable = {};
        S.professions = []; S.recipes = []; S.craft = null;
        S.quests = []; S.questMarkers = null;
        S.season = null; S.achievements = null;
        S.settings = null; clearSettingsPending(); settingsDraft = {};
        refreshSettings();
        S.tgtHostile = null; S.tgtFriendly = null;
        S.adminCaps = null; S.builder = null; S.whoExtra = null;
        S.zones = null; S.adminPanel = null; S.adminStat = null;
        retierAdmin();
        // A reconnect may land as a different character; re-sync the bar on the
        // next Char.Status. The cached slots stay up meanwhile (no empty flash).
        barChar = null;
        lastVitalsBody = null;
        lastProfessionsBody = null;
        lastQuestsBody = null;
        lastSeasonBody = null;
        lastAchvBody = null;
        if (mapMod) mapMod.onReset();
        markPregame();
        renderQuestTracker();
        renderAll();
    }

    function init(opts) {
        opts = opts || {};
        if (opts.send) api.send = opts.send;
        if (opts.prefill) api.prefill = opts.prefill;
        if (opts.onLayoutChange) api.onLayoutChange = opts.onLayoutChange;
        if (opts.onComm) api.onComm = opts.onComm;
        if (opts.onVitals) api.onVitals = opts.onVitals;
        if (opts.client && typeof opts.client === "object") api.client = opts.client;
        if (opts.spriteUrl) spriteUrl = String(opts.spriteUrl);
        if (opts.biUrl) biUrl = String(opts.biUrl);
        if (opts.skillIcons && typeof opts.skillIcons === "object") curatedIcons = opts.skillIcons;
        if (opts.quests && typeof opts.quests === "object") {
            questCfg.urls = opts.quests.urls || null;
            questCfg.csrf = String(opts.quests.csrf || "");
            questCfg.authed = !!opts.quests.authed;
        }
        if (opts.bar && typeof opts.bar === "object") {
            barCfg.url = String(opts.bar.url || "");
            barCfg.csrf = String(opts.bar.csrf || "");
            barCfg.authed = !!opts.bar.authed;
        }

        dom.app = document.getElementById("connect-app");
        markPregame();
        dom.vitals = document.getElementById("vitals-bar");
        dom.room = document.getElementById("panel-room");
        dom.occupants = document.getElementById("panel-occupants");
        dom.group = document.getElementById("panel-group");
        // The Character overlay's two fill targets live inside #panel-train.
        dom.equipment = document.getElementById("char-gear");
        dom.inventory = document.getElementById("panel-inventory");
        dom.train = document.getElementById("char-stats");
        dom.tracked = document.getElementById("panel-tracked");
        dom.selfAffects = document.getElementById("vitals-affects");
        dom.abilities = document.getElementById("panel-abilities");
        dom.chat = document.getElementById("panel-chat");
        dom.who = document.getElementById("panel-who");
        dom.hotbar = document.getElementById("hud-hotbar");
        dom.attack = document.getElementById("hud-attack");
        dom.adminstrip = document.getElementById("hud-adminstrip");
        dom.xpstrip = document.getElementById("hud-xpstrip");
        dom.xpFill = dom.xpstrip && dom.xpstrip.querySelector(".xp-fill");
        dom.xpLabel = dom.xpstrip && dom.xpstrip.querySelector(".xp-label");
        dom.micro = document.getElementById("hud-micro");
        dom.professions = document.getElementById("panel-professions");
        dom.zones = document.getElementById("panel-zones");
        dom.admin = document.getElementById("panel-admin");
        dom.inspect = document.getElementById("panel-inspect");
        dom.quests = document.getElementById("panel-quests");
        dom.season = document.getElementById("panel-season");
        dom.achievements = document.getElementById("panel-achievements");
        dom.settings = document.getElementById("panel-settings");
        dom.questTracker = document.getElementById("quest-tracker");
        dom.overlay = document.getElementById("hud-overlay");
        dom.overlayTitle = document.getElementById("hud-overlay-title");
        dom.dock = document.getElementById("hud-dock");
        dom.sheet = document.getElementById("hud-sheet");
        dom.sheetBody = document.getElementById("hud-sheet-body");
        dom.sheetTitle = document.getElementById("hud-sheet-title");
        dom.menu = document.getElementById("hud-menu");
        dom.pad = document.getElementById("hud-pad");
        if (dom.pad) {
            dom.padGrp = el("div", { class: "pad-grp" });
            dom.padGrid = el("div", { class: "pad-grid" });
            dom.pad.appendChild(dom.padGrp);
            dom.pad.appendChild(dom.padGrid);
        }
        dom.bartools = document.getElementById("hud-bartools");
        dom.more = document.getElementById("panel-more");
        // One shared tooltip element, created here so no template change is needed.
        dom.tip = document.createElement("div");
        dom.tip.id = "hud-tip";
        dom.tip.className = "hud-tip";
        dom.tip.setAttribute("role", "tooltip");
        dom.tip.hidden = true;
        document.body.appendChild(dom.tip);

        dom.app.addEventListener("click", onAppClick);
        dom.app.addEventListener("contextmenu", onAppContext);
        wireHotbarDrag();
        wireSlotHold();
        buildAttack();
        wireHotkeys();
        wireTooltips();
        loadQuestTracked();

        // A bar edit debounces its save; flush it when the tab is backgrounded
        // or closed so a last-moment pin still reaches the server (keepalive on
        // the POST lets it finish after the page goes away).
        document.addEventListener("visibilitychange", function () {
            if (document.visibilityState === "hidden") flushBar();
        });
        window.addEventListener("pagehide", flushBar);

        var toggle = document.getElementById("ui-toggle");
        if (toggle) toggle.addEventListener("click", function () {
            if (hudOn && sheetName) setSheet(null);
            setHud(!hudOn);
        });

        if (dom.dock) dom.dock.addEventListener("click", function (e) {
            var b = e.target.closest("button[data-panel]");
            if (b) { var n = b.getAttribute("data-panel"); setSheet(n === sheetName ? null : n); }
        });
        var sheetClose = document.getElementById("hud-sheet-close");
        if (sheetClose) sheetClose.addEventListener("click", function () { setSheet(null); });

        // Micro-menu: each button toggles its overlay app (sheet on phones).
        if (dom.micro) dom.micro.addEventListener("click", function (e) {
            var b = e.target.closest("button[data-overlay]");
            if (b) toggleOverlay(b.getAttribute("data-overlay"));
        });
        var overlayClose = document.getElementById("hud-overlay-close");
        if (overlayClose) overlayClose.addEventListener("click", function () { setOverlay(null); });

        // Outside tap dismisses the sheet, the overlay window and any open menu.
        // Launchers outside the micro-menu and dock (the topbar season and
        // Tension pills) carry .overlay-opener: their own onclick toggles the
        // app, so this listener must not close what they just opened.
        document.addEventListener("click", function (e) {
            // A click that re-renders its own panel (e.g. a recipe-list
            // disclosure) detaches the target before this listener runs —
            // contains() would then read "outside" and close the surface the
            // click was inside. A disconnected target was always handled by
            // its own onclick; never treat it as an outside click.
            if (e.target && e.target.isConnected === false) return;
            if (menuOpen && !dom.menu.contains(e.target) && !e.target.closest("[data-menu],.row-more,.menu-opener")) closeMenu();
            if (overlayName && !mqMobile.matches && dom.overlay &&
                !dom.overlay.contains(e.target) && !e.target.closest("#hud-micro, .overlay-opener") &&
                !dom.menu.contains(e.target)) {
                setOverlay(null);
            }
            if (!sheetName || !mqMobile.matches) return;
            if (dom.sheet.contains(e.target) || dom.dock.contains(e.target) || e.target.closest(".overlay-opener")) return;
            if (dom.menu.contains(e.target)) return;
            setSheet(null);
        });

        var colBtns = { left: document.getElementById("col-left"), right: document.getElementById("col-right") };
        ["left", "right"].forEach(function (side) {
            if (colBtns[side]) colBtns[side].addEventListener("click", function () {
                setCol(side, colBtns[side].getAttribute("aria-pressed") !== "true");
            });
        });

        placePanels();
        // Availability is form-factor-sensitive under the admin profile
        // (Who is a launcher on phones, a persistent pane on desktop).
        var onMq = function () { placePanels(); updateMicro(); api.onLayoutChange(); };
        if (mqMobile.addEventListener) mqMobile.addEventListener("change", onMq);
        else if (mqMobile.addListener) mqMobile.addListener(onMq);

        restorePrefs();
        renderAll();

        setInterval(function () {
            if (S.affects) tickAffects();
            if (S.skills.length) tickHotbar();
            if (S.craft) tickCraft();
            if (S.season && S.season.endsAt && overlayVisible("season")) tickSeasonCountdown();
        }, 1000);
    }

    // ------------------------------------------------------------------
    // Map subsystem seam — hud-map.js registers here and receives a small
    // context so the mapper reuses this file's primitives (el/fill/send/
    // menus/tips) instead of duplicating them. registerMap runs at script
    // load, before init(); every ctx function resolves its state lazily.
    // ------------------------------------------------------------------
    function registerMap(mod) {
        if (!mod || typeof mod.attach !== "function") return;
        mapMod = mod;
        mod.attach({
            el: el, fill: fill, stripColor: stripColor,
            send: sendCmd,
            prefill: function (t) { api.prefill(t); },
            openMenu: openMenu, closeMenu: closeMenu,
            showTip: showTip, hideTip: hideTip,
            toggleOverlay: toggleOverlay,
            overlayVisible: overlayVisible,
            isMobile: function () { return mqMobile.matches; },
            selfName: function () { return S.status ? String(S.status.name || "") : ""; },
            markUnread: function (on) { markOverlayUnread("map", on); },
            updateMicro: updateMicro,
            rerenderRoom: function () { if (dom.room) renderRoom(); },
            connected: function () { return S.connected; },
            // Autowalk's combat brake: an opponent bar or anyone beating on us.
            inCombat: function () {
                if (S.vitals && S.vitals.opponent_hp_pct != null) return true;
                return (S.occupants || []).some(function (o) { return o.fighting_you && !o.is_dead; });
            }
        });
    }

    // ------------------------------------------------------------------
    // Demo mode (/connect?demo=1)
    // ------------------------------------------------------------------
    function demo(opts) {
        setHud(true, false);
        // Tracked quests + a catalog stub so the Quest Log's expanded detail
        // and the objectives tracker render without the endpoints.
        questTracked = [12, 7];
        questCatalog = questCatalog || {};
        questCatalog[12] = {
            id: 12, name: "The Curio Trade", min_level: 12,
            desc: "Hadeon wants proof the marsh road is passable again — and the trolls squatting on it gone.",
            rewards: [{ kind: "cash", name: "5000 Obsidian" }, { kind: "item", name: "a curio dealer's signet" }]
        };
        questCatalog[3] = {
            id: 3, name: "Sorrows", min_level: 10,
            desc: "The sorrows of Illiar are not yet done with you.",
            steps: [{ label: "Kill - a weeping shade", need: 3 }],
            rewards: [{ kind: "xp", name: "40000 Experience" }]
        };
        // Demo mana costs are % of maxmp (300); the exact `mana` field is what
        // the client now gates on (issue #1801). Demo mp is set below so a few
        // pricier spells (e.g. sanctuary) read as "mana"-blocked.
        var bigSkills = [
            { id: 1, name: "fireball", type: "spell", percent: 91, usable: true, category: "damage", target_type: "offensive", mana_pct: 30, mana: 90, min_position: "Standing" },
            { id: 2, name: "heal", type: "spell", percent: 78, usable: true, category: "heal", target_type: "defensive", mana_pct: 40, mana: 120, min_position: "Standing" },
            { id: 3, name: "kick", type: "skill", percent: 65, usable: false, category: "damage", target_type: "none", min_position: "Fighting" },
            { id: 4, name: "meditate", type: "skill", percent: 50, usable: true, category: "misc", target_type: "none", min_position: "Sitting" },
            { id: 5, name: "lightning bolt", type: "spell", percent: 88, usable: true, category: "damage", target_type: "offensive", mana_pct: 25, mana: 75, min_position: "Standing" },
            { id: 6, name: "cure serious", type: "spell", percent: 82, usable: true, category: "heal", target_type: "defensive", mana_pct: 20, mana: 60, min_position: "Standing" },
            { id: 7, name: "bless", type: "spell", percent: 70, usable: true, category: "misc", target_type: "defensive", mana_pct: 15, mana: 45, min_position: "Standing" },
            { id: 8, name: "sanctuary", type: "spell", percent: 60, usable: true, category: "misc", target_type: "defensive", mana_pct: 50, mana: 150, min_position: "Standing" },
            { id: 9, name: "disarm", type: "skill", percent: 45, usable: true, category: "damage", target_type: "none", min_position: "Fighting" },
            { id: 10, name: "second attack", type: "passive", percent: 75, usable: false, category: "misc", target_type: "none", min_position: "Standing" },
            { id: 91, name: "Metamagic: Clarity", type: "skill", percent: 100, usable: true, category: "misc", target_type: "none", min_position: "Standing" },
            { id: 92, name: "Shield Slam", type: "skill", percent: 72, usable: true, category: "damage", target_type: "none", min_position: "Fighting" },
            { id: 60, name: "translocate", type: "spell", percent: 84, usable: true, category: "misc", target_type: "defensive", mana_pct: 25, mana: 75, min_position: "Standing" },
            { id: 61, name: "summon", type: "spell", percent: 79, usable: true, category: "misc", target_type: "defensive", mana_pct: 33, mana: 100, min_position: "Standing" },
            { id: 62, name: "backstab", type: "skill", percent: 80, usable: true, category: "damage", target_type: "offensive", min_position: "Standing" }
        ];
        // Pad to demonstrate the immortal overflow the browser now bounds.
        for (var i = 11; i <= 90; i++) bigSkills.push({ id: i, name: "spell " + i, type: (i % 3 ? "spell" : "skill"), percent: 40 + (i % 60), usable: (i % 4 !== 0), category: ["damage", "heal", "misc"][i % 3], target_type: ["offensive", "defensive", "none"][i % 3], mana_pct: 20 + (i % 40), mana: (20 + (i % 40)) * 3, min_position: "Standing" });

        var feeds = {
            "Char.Status": { name: "Aelwyn", "class": "Fated", race: "Elf", position: "Standing", level: 45, align: 350, xp: 1250000, tnl: 48000, gold: 18230, bank: 500000, remort: 3 },
            "Char.Vitals": { hp: 412, maxhp: 480, mp: 130, maxmp: 300, move: 198, maxmove: 240, position: "Standing", opponent_hp_pct: 35, metamagic: 60, metamagic_max: 100, metamagic_regen: 5, food: 27, water: 9 },
            "Game.Time": { hour: 21, hour12: 9, ampm: "pm", day: 14, day_name: "Sunday", month: 6, month_name: "the Long Shadows", year: 1247, night: true, season_id: 15, season_end: 0, events: [{ name: "Double Essence", seconds: 5400 }, { name: "Festival of Flames" }], moons: [{ id: 0, name: "Shavar", phase: 4, phase_name: "full", position: "almost directly overhead", light: "blazing bright", up: true }, { id: 3, name: "Chenchir", phase: 6, phase_name: "last quarter", position: "lowering through the western sky", light: "fading", up: true }] },
            "Char.Season": { season_id: 15, name: "Enigma of the Tempest", ends_in: 1058400, essence: { current: 1240, lifetime: 8890 }, engagement: { progress: 54.0, milestones_done: 5, xp_bonus_pct: 8, shop_discount_pct: 15, axes: [{ key: "crafting", earned: 200, cap: 365, weight: 3 }, { key: "exploration", earned: 180, cap: 310, weight: 4 }, { key: "general", earned: 140, cap: 200, weight: 4 }], unclaimed: 2, milestones: [{ n: 1, at: 8.0, done: true, claimed: true, claimable: false, reward: "+4% XP (passive)" }, { n: 2, at: 20.0, done: true, claimed: true, claimable: false, reward: "an ornate chest + -5% shop prices (passive)" }, { n: 3, at: 30.0, done: true, claimed: false, claimable: true, reward: "+40 Renown" }, { n: 4, at: 42.0, done: true, claimed: true, claimable: false, reward: "+4% XP (passive) + Memory: a tempest's echo" }, { n: 5, at: 54.0, done: true, claimed: false, claimable: true, reward: "-10% shop prices (passive)" }, { n: 6, at: 68.0, done: false, claimed: false, claimable: false, reward: "Memory: a tempest's echo" }, { n: 7, at: 82.0, done: false, claimed: false, claimable: false, reward: "+80 Renown" }, { n: 8, at: 100.0, done: false, claimed: false, claimable: false, reward: "Title: World-Walker" }], next: { at: 68.0, remaining: 14.0, reward: "Memory: a tempest's echo" } },
                tension: { locked: 4, knot_weight: 45, burden: 5, remorts: 3, summit: 10,
                    knots: [
                        { id: 1, family: "weave_watches", tier: 1, name: "The Weave Watches", weight: 20, rule: "Foes fighting you think a step sharper; you weigh half again heavier in every foe's eyes." },
                        { id: 8, family: "exposed", tier: 2, name: "Laid Bare", weight: 35, rule: "You take 25% more damage from all sources." }
                    ],
                    threads: [{ skill_id: 51, name: "Frostbite", level: 50, rarity: 2, burden: 5 }],
                    woven: 28, loose: 2, season_remorts: 11, climbs: [28, 0, 0], climb_pay: 30, best: 4, lifetime_best: 4 } },
            "Char.Achievements": { points: 45, achievements: [
                { id: 3, name: "Welcome to Ishar!", desc: "Create your first character and begin your journey within the world of Ishar!", category: "GENERAL", points: 5, done: true, date: Math.floor(Date.now() / 1000) - 86400 * 40, by: "Aelwyn" },
                { id: 5, name: "Well on your way!", desc: "Reach level 5 on any class for the first time.", category: "GENERAL", points: 5, done: true, date: Math.floor(Date.now() / 1000) - 86400 * 38, by: "Aelwyn" },
                { id: 7, name: "Circle of Rebirth", desc: "Achieve your first remort as any class, embracing the cycle of power and renewal in Ishar.", category: "GENERAL", points: 10, done: true, date: Math.floor(Date.now() / 1000) - 86400 * 2, by: "Aelwyn" },
                { id: 8, name: "The Adventure Begins", desc: "Complete your first quest and take your first step into the vast lore and challenges that Ishar offers.", category: "GENERAL", sub: "QUESTS", points: 5, done: true, date: Math.floor(Date.now() / 1000) - 7200, by: "Aelwyn" },
                { id: 9, name: "Challenge Novice", desc: "Complete your first challenge, proving your might against the formidable foes of Ishar.", category: "GENERAL", sub: "CHALLENGES", points: 10, done: true, date: Math.floor(Date.now() / 1000) - 86400 * 12, by: "Boric",
                  rewards: [{ kind: "essence", amount: 100 }] },
                { id: 14, name: "Challenge Apprentice", desc: "Complete 5 challenges in a single remort, proving your growing expertise in facing Ishar's diverse trials.", category: "GENERAL", sub: "CHALLENGES", points: 15,
                  criteria: [{ label: "Challenges: 5", met: false }],
                  rewards: [{ kind: "essence", amount: 250 }] },
                { id: 18, name: "Challenge Conqueror", desc: "Complete every unique challenge within a single cycle, proving your unparalleled dedication and mastery over the trials of Ishar.", category: "GENERAL", sub: "CHALLENGES", points: 30,
                  criteria: [{ label: "Unique Challenges This Cycle: 24", met: false }],
                  rewards: [{ kind: "title", name: "the Conqueror" }, { kind: "item", name: "a banner of the vanquished" }] },
                { id: 10, name: "Untouched Legacy", desc: "Achieve a remort in Classic mode without succumbing to death a single time, a testament to your skill and perseverance.", category: "GENERAL", sub: "CLASSIC", points: 20,
                  criteria: [{ label: "Remorts: 1", met: true }, { label: "Deaths: 0", met: false }, { label: "Game Type: Classic", met: true }] },
                { id: 13, name: "Renowned Hero", desc: "Amass 100 renown in a single remort, showcasing your dedication and mastery in the art of progression within Ishar.", category: "GENERAL", points: 15,
                  criteria: [{ label: "Renown: 100", met: false }] },
                { id: 17, name: "Seasoned Shapeshifter", desc: "Within a single season of Ishar, demonstrate your mastery and versatility by remorting as each class at least once.", category: "SEASON", points: 25,
                  criteria: [
                    { label: "Class: Warrior", met: true, group: 1 }, { label: "Remorts: 1", met: true, group: 1 },
                    { label: "Class: Cleric", met: true, group: 2 }, { label: "Remorts: 1", met: true, group: 2 },
                    { label: "Class: Magician", met: false, group: 3 }, { label: "Remorts: 1", met: false, group: 3 },
                    { label: "Class: Rogue", met: false, group: 4 }, { label: "Remorts: 1", met: false, group: 4 }
                  ],
                  rewards: [{ kind: "essence", amount: 500 }, { kind: "title", name: "the Everchanging" }] },
                { id: 21, name: "Beta Tester: Season 8", desc: "Participate in the beta testing phase of Season 8, providing valuable feedback and helping to shape the future of Ishar.", category: "SEASON", sub: "BETA", points: 10, hidden: true, done: true, date: Math.floor(Date.now() / 1000) - 86400 * 300, by: "Aelwyn" }
            ] },
            "Room.Info": { num: 3001, name: "The Grand Concourse", area: "Ishar Nexus", environment: "City", exits: { n: 3002, e: 3005, s: 3008, w: 3010, u: 3100, d: 3200, into: 3500 } },
            "Room.Occupants": { occupants: [
                { keyword: "guard", short_desc: "a towering city guard", handle: "1.guard", is_player: false, is_dead: false, is_shopkeeper: false, hostile_hint: "neutral", position: "Standing", is_loyal_follower: false, is_my_follower: false, fighting_you: false, is_your_target: false },
                { keyword: "pigeon", short_desc: "a small grey pigeon", handle: "1.pigeon", is_player: false, is_dead: false, is_shopkeeper: false, hostile_hint: "neutral", position: "Standing", is_loyal_follower: false, is_my_follower: false, fighting_you: false, is_your_target: false },
                { keyword: "thug", short_desc: "a scarred alley thug", handle: "1.thug", is_player: false, is_dead: false, is_shopkeeper: false, hostile_hint: "hostile", position: "Standing", is_loyal_follower: false, is_my_follower: false, fighting_you: false, is_your_target: true, fighting: "1.Boric" },
                { keyword: "bandit", short_desc: "a wiry crossroads bandit", handle: "1.bandit", is_player: false, is_dead: false, is_shopkeeper: false, hostile_hint: "hostile", position: "Standing", is_loyal_follower: false, is_my_follower: false, fighting_you: true, is_your_target: false },
                { keyword: "merchant", short_desc: "Hadeon the curio merchant", handle: "1.merchant", is_player: false, is_dead: false, is_shopkeeper: true, hostile_hint: "neutral", position: "Standing", is_loyal_follower: false, is_my_follower: false, fighting_you: false, is_your_target: false },
                { keyword: "Boric", short_desc: "Boric, Shield of the Dawn", handle: "1.Boric", is_player: true, is_dead: false, is_shopkeeper: false, hostile_hint: "friendly", position: "Standing", is_loyal_follower: false, is_my_follower: false, fighting_you: false, is_your_target: false, fighting: "1.thug" },
                { keyword: "Selra", short_desc: "Selra the Quiet", handle: "1.Selra", is_player: true, is_dead: false, is_shopkeeper: false, hostile_hint: "friendly", position: "Sleeping", is_loyal_follower: false, is_my_follower: false, fighting_you: false, is_your_target: false },
                { keyword: "wolf", short_desc: "a large timber wolf", handle: "1.wolf", is_player: false, is_dead: false, is_shopkeeper: false, hostile_hint: "friendly", position: "Resting", is_loyal_follower: true, is_my_follower: true, fighting_you: false, is_your_target: false },
                { keyword: "rat", short_desc: "the corpse of a sewer rat", handle: "1.rat", is_player: false, is_dead: true, is_shopkeeper: false, hostile_hint: "neutral", position: "Dead", is_loyal_follower: false, is_my_follower: false, fighting_you: false, is_your_target: false }
            ] },
            "Room.Contents": { items: [
                { name: "the corpse of a sewer rat", keywords: "corpse rat", handle: "1.corpse.rat", type: "container", vnum: -1, count: 1, is_corpse: true,
                  harvest: { profession_id: 1, profession: "Alchemy", required_rank: 30 },
                  closeable: false, closed: false, locked: false, contents: [
                    { name: "a pitted short sword", keywords: "sword short pitted", type: "weapon", vnum: 301, count: 1 },
                    { name: "a mangy rat pelt", keywords: "pelt rat mangy", type: "other", vnum: 302, count: 2 }
                ] },
                { name: "the corpse of an alley thug", keywords: "corpse thug", handle: "1.corpse.thug", type: "container", vnum: -1, count: 1, is_corpse: true,
                  closeable: false, closed: false, locked: false, contents: [] },
                { name: "an iron-banded chest", keywords: "chest iron", handle: "1.chest.iron", type: "container", vnum: 310, count: 1, no_take: true,
                  closeable: true, closed: true, locked: false, contents: [] },
                { name: "a crumpled traveling cloak", keywords: "cloak traveling crumpled", handle: "1.cloak.traveling.crumpled", type: "armor", vnum: 311, count: 1 },
                { name: "a glowing potion", keywords: "potion glowing", handle: "1.potion.glowing", type: "potion", vnum: 10, count: 2 },
                { name: "a marble fountain", keywords: "fountain marble", handle: "1.fountain.marble", type: "drink", vnum: 312, count: 1, no_take: true }
            ], nodes: [
                { name: "a vein of glittering ore", keywords: "vein ore", profession_id: 2, profession: "Enchanting", required_rank: 16 },
                { name: "a tangle of silverleaf", keywords: "silverleaf tangle", profession_id: 1, profession: "Alchemy", required_rank: 41 },
                { name: "a seam of rough crystal", keywords: "seam crystal", profession_id: 3, profession: "Artificing", required_rank: 5 }
            ] },
            "Char.Equipment": { items: [
                { name: "a magnificent helmet of red dragonscales", keywords: "helmet dragonscales", type: "armor", vnum: 1, location: "Head", condition: 100 },
                { name: "emberforged gauntlets", keywords: "gauntlets emberforged", type: "armor", vnum: 2, location: "Hands", condition: 62 },
                { name: "a talon-barbed whip", keywords: "whip talon", type: "weapon", vnum: 3, location: "Wielding", condition: 35 },
                { name: "a sturdy traveling pack", keywords: "pack traveling", type: "container", vnum: 4, location: "Back", closeable: true, closed: false, contents: [
                    { name: "a flask of lamp oil", keywords: "flask oil", count: 2 },
                    { name: "a coil of silk rope", keywords: "rope silk coil", count: 1 },
                    // Duplicate rows (no count) — the game emits these; the HUD
                    // folds them to "a glyph of teleportation ×2".
                    { name: "a glyph of teleportation", keywords: "glyph teleportation" },
                    { name: "a glyph of teleportation", keywords: "glyph teleportation" }
                ] },
                { name: "a rune-locked coffer", keywords: "coffer runelocked", type: "container", vnum: 5, location: "Held", closeable: true, closed: true, locked: true }
            ] },
            "Char.Inventory": { items: [
                { name: "a glowing potion", keywords: "potion glowing", type: "potion", vnum: 10, count: 3 },
                // Two separate rows for the same scroll — fold to ×2.
                { name: "a scroll of recall", keywords: "scroll recall", type: "scroll", vnum: 12, count: 1 },
                { name: "a scroll of recall", keywords: "scroll recall", type: "scroll", vnum: 12 },
                // Profession context: gear_type joins enchant targeting;
                // disenchant_rank feeds the enchanter's context-menu entry.
                { name: "a quilted woolen hood", keywords: "hood woolen quilted", type: "armor", vnum: 20, count: 1, gear_type: 6, disenchant_rank: 9 },
                { name: "a tarnished silver band", keywords: "band silver tarnished", type: "armor", vnum: 21, count: 1, gear_type: 4, disenchant_rank: 45 },
                { name: "a leather sack", keywords: "sack leather", type: "container", vnum: 11, count: 1, closeable: true, closed: false, contents: [{ name: "a brass key", keywords: "key brass", count: 1 }] }
            ], coins: [{ name: "gold", vnum: 0, count: 18230 }, { name: "silver", vnum: 0, count: 340 }, { name: "obsidian", vnum: 0, count: 12 }], components: [
                { name: "a pinch of sulfur", keywords: "sulfur pinch", vnum: 9001, count: 7 },
                { name: "a vial of powdered silver", keywords: "silver vial powdered", vnum: 9002, count: 3 },
                { name: "a sprig of nightshade", keywords: "nightshade sprig", vnum: 9003, count: 12 },
                { name: "a shard of frost quartz", keywords: "quartz frost shard", vnum: 9004, count: 5 }
            ], treasure: 620 },
            "Char.Affects": { buffs: [{ name: "Stoneskin", id: 101, duration: 1800 }, { name: "Haste", id: 102, duration: 240 }], debuffs: [{ name: "Poison", id: 201, duration: 45 }], maintained: [{ name: "Detect Invisibility", id: 301, duration: 600, target: "self" }, { name: "Shroud", id: 302, duration: 900, target: "Boric", skill: "shroud", handle: "1.boric", releasable: true }] },
            "Group.Update": { leader: "Aelwyn", size: 8, members: [
                { name: "Aelwyn", level: 45, hp_pct: 86, mp_pct: 85, mv_pct: 82, position: "Standing", race: "Elf", "class": "Magician", leader: true, in_room: true, is_tank: false, fighting_name: "a scarred alley thug", threat: 40, tank_threat: 120, threat_level: "low", room: "The Grand Concourse", vnum: 3001, zone: 90 },
                { name: "Boric", level: 43, hp_pct: 30, mp_pct: 40, mv_pct: 75, position: "Standing", race: "Dwarf", "class": "Warrior", leader: false, in_room: true, is_tank: true, fighting_name: "a scarred alley thug", threat: 120, room: "The Grand Concourse", vnum: 3001, zone: 90 },
                { name: "Selra", level: 41, hp_pct: 95, mp_pct: 90, mv_pct: 88, position: "Sleeping", race: "Human", "class": "Cleric", leader: false, in_room: false, is_tank: false, room: "Cramped Alcove", vnum: 3014, zone: 90 },
                { name: "Kael", level: 39, hp_pct: 72, mp_pct: 60, mv_pct: 80, position: "Standing", race: "Human", "class": "Ranger", leader: false, in_room: false, is_tank: false, room: "Village Square", vnum: 5003, zone: 91, area: "Kingdom of Jolnara" },
                { name: "Doran", level: 44, hp_pct: 88, mp_pct: 55, mv_pct: 66, position: "Standing", race: "Dwarf", "class": "Cleric", leader: false, in_room: false, is_tank: false, room: "Ashen Hollow", vnum: 4210, zone: 99, area: "Shrouded Vale" },
                { name: "Mirena", level: 42, hp_pct: 100, mp_pct: 78, mv_pct: 91, position: "Standing", race: "Half-Elf", "class": "Cleric", leader: false, in_room: true, is_tank: false, room: "The Grand Concourse", vnum: 3001, zone: 90 },
                { name: "Thane", level: 40, hp_pct: 64, mp_pct: 30, mv_pct: 58, position: "Stunned", race: "Human", "class": "Warrior", leader: false, in_room: true, is_tank: false, fighting_name: "a scarred alley thug", threat: 70, room: "The Grand Concourse", vnum: 3001, zone: 90 },
                { name: "Ysolde", level: 38, hp_pct: 41, mp_pct: 62, mv_pct: 44, position: "Fleeing", race: "Elf", "class": "Ranger", leader: false, in_room: false, is_tank: false, room: "Sunken Causeway", vnum: 4180, zone: 99, area: "Shrouded Vale" }
            ], allies: [
                { name: "a large timber wolf", owner: "Aelwyn", hp_pct: 55, mp_pct: 100, mv_pct: 95, position: "Resting", in_room: true, is_tank: false },
                { name: "a lesser fire elemental", owner: "Mirena", hp_pct: 100, mp_pct: 100, mv_pct: 100, position: "Standing", in_room: true, is_tank: false }
            ] },
            "Char.Skills": { skills: bigSkills },
            "Char.Who": { players: [
                { name: "Aelwyn", level: 45, race: "Elf", "class": "Magician", title: "the Tempest-Touched", following_me: false, is_my_leader: false },
                { name: "Selra", level: 44, race: "Human", "class": "Cleric", title: "Voice of the Dawn", following_me: true, is_my_leader: false },
                { name: "Boric", level: 43, race: "Dwarf", "class": "Warrior", title: "Shield of the Dawn", following_me: false, is_my_leader: true }
            ], hidden: 1 },
            "Char.Cooldowns": { cooldowns: [{ id: 3, remaining: 8 }], usable: { "3": false } },
            "Char.Train": { stats: [{ name: "Str", value: 18, add: 2 }, { name: "Int", value: 25 }, { name: "Wis", value: 20 }], xp: 1250000, xp_pct: 62, can_advance: true, aux: [{ name: "Crit", value: "12.5% (+2%)" }], resources: [{ name: "Practices", value: 5, max: 10 }, { name: "Trains", value: 2, max: 2 }] },
            "Char.Professions": { professions: [
                { id: 1, name: "Alchemy", verb: "craft", rank: 34, max_rank: 99, tier: "Journeyman", recipes_known: 21, recipes_total: 58 },
                { id: 2, name: "Enchanting", verb: "enchant", rank: 12, max_rank: 99, tier: "Novice", recipes_known: 6, recipes_total: 44 }
            ] },
            "Char.Recipes": { recipes: [
                { id: 101, profession_id: 1, name: "minor healing draught", category: "Draughts", min_rank: 30, duration: 20,
                  result: { name: "a minor healing draught", type: "Potion", qty: 2, props: ["Restores 4d8+5 health"] },
                  components: [{ kind: "item", vnum: 9001, name: "a pinch of sulfur", count: 2 }, { kind: "item", vnum: 9003, name: "a sprig of nightshade", count: 1 }] },
                { id: 102, profession_id: 1, name: "tincture of stone", category: "Draughts", min_rank: 39, duration: 30,
                  result: { name: "a tincture of stone", type: "Potion", qty: 1, level: 20, props: ["Quaff to cast stone skin (level 20)"] },
                  components: [{ kind: "item", vnum: 9099, name: "a lump of granite dust", count: 1 }, { kind: "treasure", amount: 500 }] },
                { id: 106, profession_id: 1, name: "weak salve", category: "Draughts", min_rank: 10, duration: 15,
                  result: { name: "a weak salve", type: "Potion", qty: 1, props: ["Cures poison"] },
                  components: [{ kind: "item", vnum: 9003, name: "a sprig of nightshade", count: 1 }] },
                { id: 103, profession_id: 1, name: "alchemist's fire", category: "Reagents", min_rank: 22, duration: 25,
                  result: { name: "a flask of alchemist's fire", type: "Weapon oil", qty: 1 },
                  components: [{ kind: "item", vnum: 9001, name: "a pinch of sulfur", count: 4 }, { kind: "location", label: "a forge" }] },
                { id: 104, profession_id: 1, name: "spark reagent", category: "Reagents", min_rank: 30, duration: 18,
                  result: { name: "a spark reagent", type: "Component", qty: 1, qty_max: 3 },
                  components: [{ kind: "item", vnum: 9002, name: "a vial of powdered silver", count: 2 }] },
                { id: 105, profession_id: 1, name: "elixir of vigor", category: "Elixirs", min_rank: 45, duration: 40,
                  result: { name: "an elixir of vigor", type: "Potion", qty: 1, bind_on_craft: true, props: ["Restores 25 stamina", "It causes your muscles to swell with power. (+2 Strength)"] },
                  components: [{ kind: "item", vnum: 9004, name: "a shard of frost quartz", count: 3 }, { kind: "treasure", amount: 300 }] },
                { id: 201, profession_id: 2, name: "minor soothing", category: "Head", min_rank: 8, duration: 20, target_gear_type: 6,
                  effects: ["It soothes your mind and steadies your focus. (+3 Focus)"],
                  components: [{ kind: "item", vnum: 9002, name: "a vial of powdered silver", count: 1 }] },
                { id: 204, profession_id: 2, name: "warding sigil", category: "Body", min_rank: 10, duration: 22, target_gear_type: 2,
                  effects: ["It hums with a protective ward. (+5 Armor)", "It steels you against harm. (fire Resistance)"],
                  components: [{ kind: "item", vnum: 9001, name: "a pinch of sulfur", count: 1 }] },
                { id: 205, profession_id: 2, name: "fleetfoot glyph", category: "Feet", min_rank: 14, duration: 22, target_gear_type: 5,
                  effects: ["Time seems to quicken around you. (+10% Haste)"],
                  components: [{ kind: "item", vnum: 9004, name: "a shard of frost quartz", count: 1 }] },
                { id: 202, profession_id: 2, name: "keened edge", category: "Weapon", min_rank: 16, duration: 30, target_gear_type: 0,
                  effects: ["Its edge bites deeper. (+2 Damage)", "Its swing is straight and true. (+1 Attack)"],
                  components: [{ kind: "item", vnum: 9004, name: "a shard of frost quartz", count: 2 }, { kind: "treasure", amount: 800 }] },
                { id: 206, profession_id: 2, name: "aegis boon", category: "Shield", min_rank: 22, duration: 28, target_gear_type: 1,
                  effects: ["It turns aside blows meant for you. (+4 Armor)"],
                  components: [{ kind: "item", vnum: 9002, name: "a vial of powdered silver", count: 1 }] },
                { id: 203, profession_id: 2, name: "greater arcane dust", category: "Transmutation", min_rank: 20, duration: 10,
                  components: [{ kind: "item", vnum: 9002, name: "a vial of powdered silver", count: 2 }] }
            ] },
            "Char.Craft": { active: true, kind: "craft", name: "minor healing draught", profession_id: 1, remaining: 14, duration: 20, quantity: 2, chain_remaining: 3 },
            "Char.Quests": { quests: [
                { id: 12, name: "The Curio Trade", status: "In Progress", completions: 0, ready: false, steps: [
                    { i: 0, label: "Kill - a marsh troll", done: 3, need: 5 },
                    { i: 1, label: "a whisper on the wind", done: 0, need: 1, mystify: true }
                ] },
                { id: 7, name: "The Long Watch", status: "Ready for Turn-In", completions: 0, ready: true, steps: [
                    { i: 0, label: "Retrieve - a signal lantern", done: 1, need: 1 }
                ] },
                { id: 21, name: "Whispers Below", status: "In Progress", completions: 0, ready: false, steps: [
                    { i: 0, label: "Find - The Sunken Vestry", done: 0, need: 1 },
                    { i: 1, label: "Kill - a drowned acolyte", done: 2, need: 4 }
                ] },
                { id: 30, name: "Escort: The Salt Road", status: "Failed", completions: 0 },
                { id: 3, name: "Sorrows", status: "Completed", completions: 1 },
                { id: 5, name: "Xymar's Errand", status: "Not Started", completions: 2, repeatable: true }
            ] },
            "Room.QuestMarkers": { zone: 1, markers: [
                { vnum: 3002, kind: "giver", mob: "Hadeon the curio merchant", quests: [{ id: 12, name: "The Curio Trade" }] },
                { vnum: 3008, kind: "turnin", mob: "Captain Voss", quests: [{ id: 7, name: "The Long Watch" }] }
            ], nearby: 3 },
            "Char.Settings": {"prompt": "caster", "settings": [{"name": "ansi", "tier": "account", "group": null, "type": "bool", "value": true, "set": "settings ansi", "desc": "ANSI terminal support"}, {"name": "colorscheme", "tier": "account", "group": "color", "type": "enum", "options": [{"value": "0", "label": "None"}, {"value": "1", "label": "Sparse"}, {"value": "2", "label": "Standard"}, {"value": "3", "label": "Vivid"}, {"value": "4", "label": "Muted"}, {"value": "5", "label": "Classic"}], "value": "2", "set": "settings color", "desc": "Color scheme"}, {"name": "foreground", "tier": "account", "group": "color", "type": "enum", "options": [{"value": "0", "label": "Black"}, {"value": "1", "label": "Red"}, {"value": "2", "label": "Green"}, {"value": "3", "label": "Yellow"}, {"value": "4", "label": "Blue"}, {"value": "5", "label": "Magenta"}, {"value": "6", "label": "Cyan"}, {"value": "7", "label": "White"}, {"value": "8", "label": "Bright Black"}, {"value": "9", "label": "Bright Red"}, {"value": "10", "label": "Bright Green"}, {"value": "11", "label": "Bright Yellow"}, {"value": "12", "label": "Bright Blue"}, {"value": "13", "label": "Bright Magenta"}, {"value": "14", "label": "Bright Cyan"}, {"value": "15", "label": "Bright White"}], "value": "7", "set": "settings color foreground", "desc": "Foreground color"}, {"name": "background", "tier": "account", "group": "color", "type": "enum", "options": [{"value": "0", "label": "Black"}, {"value": "1", "label": "Red"}, {"value": "2", "label": "Green"}, {"value": "3", "label": "Yellow"}, {"value": "4", "label": "Blue"}, {"value": "5", "label": "Magenta"}, {"value": "6", "label": "Cyan"}, {"value": "7", "label": "White"}], "value": "0", "set": "settings color background", "desc": "Background color"}, {"name": "256color", "tier": "account", "group": null, "type": "bool", "value": true, "set": "settings 256color", "desc": "256-color mode (off = basic 16 colors)"}, {"name": "paged", "tier": "account", "group": null, "type": "bool", "value": true, "set": "settings paged", "desc": "Page long output"}, {"name": "clear", "tier": "account", "group": null, "type": "bool", "value": false, "set": "settings clear", "desc": "Screen clearing between pages"}, {"name": "echo", "tier": "account", "group": null, "type": "bool", "value": true, "set": "settings echo", "desc": "Echo your conversation back"}, {"name": "parse", "tier": "account", "group": null, "type": "bool", "value": true, "set": "settings parse", "desc": "Check input for repeated/stacked commands"}, {"name": "system", "tier": "account", "group": null, "type": "bool", "value": true, "set": "settings system", "desc": "Show system messages"}, {"name": "nudges", "tier": "account", "group": null, "type": "enum", "options": [{"value": "all", "label": "All"}, {"value": "new", "label": "New Only"}, {"value": "off", "label": "Off"}], "value": "new", "set": "settings nudges", "desc": "In-game tips: All / New Only / Off"}, {"name": "autolevel", "tier": "character", "group": null, "type": "bool", "value": false, "default": false, "set": "settings autolevel", "set_default": "settings defaults autolevel", "desc": "Level automatically at 100% experience"}, {"name": "groupsplit", "tier": "character", "group": "autoloot", "type": "bool", "value": true, "default": true, "set": "settings autoloot groupsplit", "set_default": "settings defaults autoloot groupsplit", "desc": "Split looted coins with your group"}, {"name": "components", "tier": "character", "group": "autoloot", "type": "bool", "value": true, "default": false, "set": "settings autoloot components", "set_default": "settings defaults autoloot components", "desc": "Loot components"}, {"name": "alltomes", "tier": "character", "group": "autoloot", "type": "bool", "value": false, "default": false, "set": "settings autoloot alltomes", "set_default": "settings defaults autoloot alltomes", "desc": "Loot all tomes"}, {"name": "unknowntomes", "tier": "character", "group": "autoloot", "type": "bool", "value": true, "default": true, "set": "settings autoloot unknowntomes", "set_default": "settings defaults autoloot unknowntomes", "desc": "Loot unknown but learnable tomes"}, {"name": "coins", "tier": "character", "group": "autoloot", "type": "bool", "value": true, "default": true, "set": "settings autoloot coins", "set_default": "settings defaults autoloot coins", "desc": "Loot coins"}, {"name": "magicalitems", "tier": "character", "group": "autoloot", "type": "bool", "value": true, "default": false, "set": "settings autoloot magicalitems", "set_default": "settings defaults autoloot magicalitems", "desc": "Loot magical items"}, {"name": "mundaneitems", "tier": "character", "group": "autoloot", "type": "bool", "value": false, "default": false, "set": "settings autoloot mundaneitems", "set_default": "settings defaults autoloot mundaneitems", "desc": "Loot mundane items"}, {"name": "questitems", "tier": "character", "group": "autoloot", "type": "bool", "value": true, "default": true, "set": "settings autoloot questitems", "set_default": "settings defaults autoloot questitems", "desc": "Loot needed quest items"}, {"name": "keys", "tier": "character", "group": "autoloot", "type": "bool", "value": true, "default": true, "set": "settings autoloot keys", "set_default": "settings defaults autoloot keys", "desc": "Loot keys"}, {"name": "treasure", "tier": "character", "group": "autoloot", "type": "bool", "value": true, "default": true, "set": "settings autoloot treasure", "set_default": "settings defaults autoloot treasure", "desc": "Loot treasure"}, {"name": "wimpy", "tier": "character", "group": null, "type": "int", "min": 0, "max": 40, "value": 20, "default": 25, "set": "settings wimpy", "set_default": "settings defaults wimpy", "desc": "Auto-flee below this % health (0 = off)"}, {"name": "autoexits", "tier": "character", "group": null, "type": "bool", "value": true, "default": true, "set": "settings autoexits", "set_default": "settings defaults autoexits", "desc": "Show obvious exits with the room"}, {"name": "combat", "tier": "character", "group": "verbose", "type": "bool", "value": true, "default": false, "set": "settings verbose combat", "set_default": "settings defaults verbose combat", "desc": "Verbose combat information"}, {"name": "healing", "tier": "character", "group": "verbose", "type": "bool", "value": false, "default": false, "set": "settings verbose healing", "set_default": "settings defaults verbose healing", "desc": "Verbose healing information"}, {"name": "alignment", "tier": "character", "group": "verbose", "type": "bool", "value": false, "default": false, "set": "settings verbose alignment", "set_default": "settings defaults verbose alignment", "desc": "Verbose alignment information"}, {"name": "karma", "tier": "character", "group": "verbose", "type": "bool", "value": false, "default": false, "set": "settings verbose karma", "set_default": "settings defaults verbose karma", "desc": "Verbose karma information"}, {"name": "experience", "tier": "character", "group": "verbose", "type": "bool", "value": true, "default": true, "set": "settings verbose experience", "set_default": "settings defaults verbose experience", "desc": "Verbose experience information"}, {"name": "levelup", "tier": "character", "group": "verbose", "type": "bool", "value": true, "default": true, "set": "settings verbose levelup", "set_default": "settings defaults verbose levelup", "desc": "Verbose level-up information"}, {"name": "effects", "tier": "character", "group": "verbose", "type": "bool", "value": false, "default": false, "set": "settings verbose effects", "set_default": "settings defaults verbose effects", "desc": "Verbose effects information"}, {"name": "skilllevels", "tier": "character", "group": "verbose", "type": "bool", "value": false, "default": false, "set": "settings verbose skilllevels", "set_default": "settings defaults verbose skilllevels", "desc": "Verbose skill-level information"}, {"name": "sanctuary", "tier": "character", "group": "verbose", "type": "bool", "value": false, "default": false, "set": "settings verbose sanctuary", "set_default": "settings defaults verbose sanctuary", "desc": "Verbose sanctuary information"}, {"name": "protection", "tier": "character", "group": "verbose", "type": "bool", "value": false, "default": false, "set": "settings verbose protection", "set_default": "settings defaults verbose protection", "desc": "Verbose protection information"}, {"name": "allies", "tier": "character", "group": "verbose", "type": "bool", "value": false, "default": false, "set": "settings verbose allies", "set_default": "settings defaults verbose allies", "desc": "Verbose allies information"}, {"name": "cooldowns", "tier": "character", "group": "verbose", "type": "bool", "value": true, "default": false, "set": "settings verbose cooldowns", "set_default": "settings defaults verbose cooldowns", "desc": "Verbose cooldown information"}, {"name": "melee_prompt", "tier": "character", "group": "prompt", "type": "string", "max": 75, "value": "~*hH ~*mM ~XX [~p:~*c][~o:~*d] ~e>", "default": "~*hH ~*mM ~XX [~p:~*c][~o:~*d] ~e>", "set": "settings melee_prompt", "set_default": "settings defaults melee_prompt", "desc": "Prompt format for melee characters"}, {"name": "caster_prompt", "tier": "character", "group": "prompt", "type": "string", "max": 75, "value": "~*hH ~*mM ~*vV ~XX ~e> ", "default": "~*hH ~*mM ~*vV ~XX [~p:~*c][~o:~*d] ~e>", "set": "settings caster_prompt", "set_default": "settings defaults caster_prompt", "desc": "Prompt format for spellcasters"}], "toggles": [{"name": "world", "value": true, "toggle": "channels world", "desc": "Hear and speak on the World channel"}, {"name": "bazaar", "value": true, "toggle": "channels bazaar", "desc": "Hear and speak on the Bazaar channel"}, {"name": "recruit", "value": false, "toggle": "channels recruit", "desc": "Hear and speak on the Recruit channel"}, {"name": "quiet", "value": false, "toggle": "quiet", "desc": "Refuse tells from anyone outside your group or room"}, {"name": "walking", "value": false, "toggle": "walking", "desc": "Walk instead of running"}, {"name": "safety", "value": true, "toggle": "safety", "desc": "Refuse to attack other players"}]},
            "Char.Death": { vnum: 3020, name: "Crumbled Ledge", zone: "Ishar Nexus", time: Math.floor(Date.now() / 1000) - 240 }
        };
        Object.keys(feeds).forEach(function (k) { onGmcp(k, JSON.stringify(feeds[k])); });
        // The real Comm.Channel labels + line formats the game emits (see
        // ishar-mud get_message_type_string / do_channel): global channels bake
        // in a "[World] " prefix, say/tell/etc. are sentence-form.
        [
            { channel: "World", text: "[World] Boric: anyone up for a UDN run?" },
            { channel: "Bazaar", text: "[Bazaar] Hadeon: WTS dragonscale helm, pst" },
            { channel: "Tell", text: "Selra told you, \"omw, 2 rooms out\"" },
            { channel: "Recruit", text: "[Recruit] Mage: how do I cast spells?" },
            { channel: "Group", text: "You told the group, \"pulling in 5\"" },
            { channel: "Say", text: "Aelwyn said, \"ready when you are\"" }
        ].forEach(function (c) { onGmcp("Comm.Channel", JSON.stringify(c)); });

        // ?demo=admin — the staff fixtures, layered last so the re-tier and
        // the who-supplement merge render over the sample player state.
        // Fed under the replay flag so the Inspector arms without popping.
        if (opts && opts.admin) {
            setReplaying(true);
            var adminFeeds = {
                "Admin.Stat": {
                    kind: "person", is_player: true, name: "Boric", vnum: 0,
                    level: 43, race: "Dwa", "class": "Warrior", position: "Standing",
                    hp: [412, 480, 12], mana: [300, 300, 0], mv: [198, 240, 0], fp: [80, 80, 0],
                    saves: { fort: [12, 3], ref: [10, 0], wil: [14, 1] },
                    wpn: [2, 6, 3], crit: [125, 2], expertise: [4, 1], comm: 3,
                    edge: [3, 6], charges: { animist: 0, soulweaver: 0 },
                    carrying: { n: 10, kg: 42, max_kg: 100, move_pct: 0 },
                    idle: 90, online: 123456, age: { yr: 21, mon: 4 },
                    leader: "", fighting: "", followers: ["a war hound"],
                    upgrades: { remort: [["Attack", 2], ["Critical", 1], ["Speed", 3]],
                                account: [["Vit HP", 2], ["XP Bonus", 1]] },
                    account: { id: 123, email: "boric@example.com", name: "boric-acct", num_online: 1, gift: 0 },
                    xp_bonus: 8,
                    spells: [{ name: "sanctuary", secs: 120 }, { name: "stone skin", secs: 1740 }]
                },
                "Admin.Caps": { level: 24, label: "Eternal", caps: {
                    "goto": true, stat: true, set: true, zones: true,
                    purge: true, regen: true, show: true, snoop: true,
                    trans: true, bolt: true, admin: true, ban: true,
                    bounty: true, season: false } },
                "Admin.Builder": {
                    set_o: { vnum: 41230, name: "a rusty dagger", keyword: "dagger rusty", permitted: true },
                    zone: { id: 30, name: "Ritani" } },
                "Admin.Panel": {
                    maintenance: false, beta: "off", multiplay: 2,
                    features: true, autocycle: true,
                    season: { id: 15, state: "normal", enigma: "Enigma of the Tempest",
                              next_enigma: "Enigma of Ashes",
                              expires: Math.floor(Date.now() / 1000) + 1058400 },
                    hour: 21, can_season: false,
                    moons: [
                        { name: "Shavar", phase: 4, phase_name: "full" },
                        { name: "Tregalien", phase: 1, phase_name: "waxing crescent" },
                        { name: "Fandaro", phase: 2, phase_name: "first quarter" },
                        { name: "Chenchir", phase: 6, phase_name: "last quarter" }
                    ] },
                "Admin.Zones": { zones: [
                    { id: 2, name: "Mareldjan Park", parent: 0, elapsed: 12, lifespan: 40, fails: 0, occ: "O", live: true, noregen: false, skip: false, rooms: 58, first: 4001 },
                    { id: 19, name: "Shinerock Mines", parent: 0, elapsed: 35, lifespan: 40, fails: 0, occ: "", live: true, noregen: false, skip: false, rooms: 84, first: 19001 },
                    { id: 30, name: "Ritani", parent: 0, elapsed: 3, lifespan: 60, fails: 0, occ: "S", live: true, noregen: false, skip: false, rooms: 112, first: 30001 },
                    { id: 44, name: "The Sunken Vaults", parent: 30, elapsed: -1, lifespan: 90, fails: 2, occ: "", live: true, noregen: false, skip: false, rooms: 41, first: 44001 },
                    { id: 51, name: "Stormreach Spire", parent: 0, elapsed: 58, lifespan: 60, fails: 0, occ: "", live: true, noregen: false, skip: true, rooms: 66, first: 51001 },
                    { id: 63, name: "Cinderfall Approach", parent: 0, elapsed: -1, lifespan: 0, fails: 0, occ: "O", live: true, noregen: true, skip: false, rooms: 23, first: 63001 },
                    { id: 71, name: "The Glass Orchard", parent: 0, elapsed: 20, lifespan: 45, fails: 0, occ: "", live: false, noregen: false, skip: false, rooms: 37, first: 71001 }
                ], truncated: false },
                "Admin.WhoExtra": { players: [
                    { name: "Aelwyn", level: 24, label: "Eternal", room_vnum: 3001,
                      room_name: "The Temple Square", idle: 0, invis: 22, account: "aelwyn-acct" },
                    { name: "Boric", level: 15, label: "", room_vnum: 4188,
                      room_name: "A Muddy Track", idle: 90, invis: 0, account: "boric-acct" },
                    { name: "Selra", level: 21, label: "Aspirant", room_vnum: 3054,
                      room_name: "The Bazaar", idle: 660, invis: 0,
                      snooping: "Boric", account: "selra-acct" }
                ] }
            };
            Object.keys(adminFeeds).forEach(function (k) {
                onGmcp(k, JSON.stringify(adminFeeds[k]));
            });
            setReplaying(false);
        }
        setConnected(true);
    }

    window.IsharHUD = { init: init, onGmcp: onGmcp, reset: reset, setConnected: setConnected, setReplaying: setReplaying, completions: completions, cycleTarget: cycleTarget, keyHelp: keyHelp, demo: demo, registerMap: registerMap, toggleSettings: toggleSettings, refreshSettings: refreshSettings };
})();
