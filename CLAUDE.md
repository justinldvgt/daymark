# Daymark

Automatic time tracking: tracker for macOS and Windows -> Node server with SQLite -> dashboard.

## Commands

- `npm test` - all server and calculation tests (under a second)
- `npm run demo` - dashboard with made-up data, in memory, port 4701. Use this to check UI changes.
- `npm start` - real server, port 4700, real data in `data/`
- `cd tracker && swift run TrackerCheck` - tracker logic checks (XCTest needs full Xcode, so it isn't used)
- `./tracker/build-app.sh` - builds `tracker/dist/Daymark.app`
- `tracker\windows\build.cmd` - builds the Windows tracker; `build.cmd check` runs its logic checks. Without a PC, GitHub Actions runs both, plus `test/windows.ps1` (service, server and tracker together)

## Layout

- `src/core.js` - pure calculation: events -> sessions -> labelled slices. The heart of the app.
- `src/time.js` - time zone and calendar helpers
- `src/reports.js` - what the dashboard asks for; `src/store.js` - SQLite; `src/server.js` - HTTP and access control
- `public/` - dashboard, plain HTML/CSS/JS with no build step; `charts.js` draws the SVG, `grid.js` calculates the average week
- `tracker/Sources/TrackerCore` - testable logic; `tracker/Sources/Daymark` - the menu-bar app
- `tracker/windows/` - the Windows tracker: `Core.cs` testable logic, `Tray.cs` the taskbar app, `Server.cs` keeps the server running. C# 5 only, for the compiler that comes with Windows

## Rules

- No npm dependencies and no build step.
- Privacy: the tracker records only the time of input. Never add key contents, window titles or app names.
- Only raw events are stored. Sessions and totals are always calculated, so a new idle limit applies to all history.
- Each event carries the mode and project chosen when it happened. Later changes never relabel the past.
- A session starts only when two inputs fall within 90 seconds (`CONFIRM_MS`). The tracker looks every 30 seconds; keep that well below half of it.
- Time on several devices at once counts once (`flatten` in `core.js`).
- Day boundaries follow the `timeZone` setting, including 23- and 25-hour days. Never use fixed 24-hour arithmetic for dates.
- Without a password the server accepts only localhost. Keep the Host check and the JSON-only check; they block other websites.
- The dashboard is dark only. Black is the base, with faint slow gradients behind the page that stand still under reduced motion. Cyan (`--work`) means work or selected; grey means leisure. Magenta (`--action`) is the highlight, only for actions and for what is happening now: solid (`.primary`) to create or save, text or outline (`.soft`, `.link`) for lighter actions, and none on Cancel or Close; orange (`.danger`, `--bad`) for ones that take something away.
- Put user text into the page with `textContent`, never `innerHTML`.
- Don't copy code from andreasknoor/worktracker. It has no licence.

- The two trackers follow the same rules. Change one, change the other.

## Tracker protocol

`POST /api/events` with `Authorization: Bearer <device key>`:

    {"events": [{"t": 1767261600000, "mode": "auto|work|leisure", "project": "<id or null>"}]}

Returns `{accepted, duplicates, rejected}`. Resending is harmless. Bad events are dropped, not refused, so they can't block a queue.
`GET /api/tracker` returns today's totals and the active projects.
