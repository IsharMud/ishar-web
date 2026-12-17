# Feedback triage bulk actions and merged fixes: verification proofs

Headless-Chromium screenshots of the real `feedback_dashboard.html` and
`feedback_detail.html` with `admin-console.css`. They were rendered by the
real views under stub settings, against an in-memory SQLite copy of the
feedback tables with six sample reports. The bulk POST is mocked in the
browser, so the page script runs but no server does. Not run against the live
database.

- `bulk-selected.png`: three rows picked and the sticky bulk bar.
- `bulk-result.png`: after Resolve. Two reports were resolved and repainted
  in place; a won't-fix was skipped, with its reason in the note, and stays
  picked.
- `bulk-phone.png`: the bar at a 390px width (iPhone 13), with its count and
  clear on one line, the note on the next, and the three verbs below.
- `merged-detail.png`: a report whose fix PR merged: the hero pill, plus the
  GitHub state and fix rows in Details.
- `merged-row-phone.png`: the merged pill on a list row at 390px.
