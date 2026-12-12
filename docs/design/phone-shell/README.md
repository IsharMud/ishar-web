# Phone shell — reference shots

Headless-Chromium screenshots of the real client in `?demo=1` with touch
emulation, built with the `../topbar-widths/build_preview.py` harness (served
over HTTP so the icon sprite loads). See `docs/design/decisions.md`
(2026-12-11, "The phone client has two postures").

- `portrait-play.png` — 390×844, keyboard down: 31 terminal rows in combat.
- `portrait-hold.png` — a bar slot held: its menu with the room's targets.
- `portrait-type.png` — keyboard up (viewport shrunk by 336px): completion
  chip above the keys, 22 rows.
- `landscape-play.png` — 844×390: rails either side of an 80-column terminal.

The demo feed is a worst case for the vitals strip (foe, an extra resource
and three affects at once). Emulation only — not a real device.
- `friend-target.png` — the action row with the ✚ control (decisions.md
  2026-12-12): typical, a two-page bar, the crowded worst case, landscape.
  Taken before the ⚔ chip's corners were squared on phones.
