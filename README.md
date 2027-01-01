# Daymark

Automatic time tracking that stays on your own computer. A small Mac menu-bar
app notices *when* you use the keyboard or mouse, never what you type or which
app you are in. A server turns those moments into sessions, and a dashboard
shows your day, week and projects.

Inspired by [andreasknoor/worktracker](https://github.com/andreasknoor/worktracker).
Daymark is written from scratch and shares no code with it.

## What it does

- **Tracks by itself.** Nothing to start or stop. A long pause ends a session, and a bumped desk doesn't start one.
- **Separates work and leisure.** Weekdays count as work and weekends as leisure, unless you choose otherwise in the menu bar.
- **Projects.** Pick one in the menu bar and work time goes to it.
- **Several computers.** Each has its own key. Overlapping time counts once.
- **Works offline.** The tracker keeps activity until the server is back.
- **Dashboard.** Today against your goal, totals, timeline, tables, filters and comparison with the period before.

## Try it

Needs Node 24 or newer. There is nothing to install.

```sh
npm run demo    # made-up data at http://localhost:4701
```

## Set it up on a Mac

1. Run `npm start` and open http://localhost:4700.
2. Choose **Create a device key**, name this computer and copy the key.
3. Build the tracker with `./tracker/build-app.sh` (needs Apple's Command Line Tools), then move `tracker/dist/Daymark.app` to Applications and open it.
4. Paste the key. Turn on **Start at login** in the menu.
5. Run `npm run service install` to keep the server running in the background. `npm run service uninstall` undoes it.

Time is stored in `data/daymark.db`. To back it up, stop the server and copy the `data` folder.

## Settings for the server

| Variable | Default | Meaning |
|---|---|---|
| `DAYMARK_PORT` | `4700` | Port |
| `DAYMARK_DB` | `data/daymark.db` | Database file |
| `DAYMARK_HOST` | `127.0.0.1` | Address to listen on |
| `DAYMARK_PASSWORD` | none | Dashboard password, required for any other host |

To track several computers, run the server on a machine they can all reach, set
a password and put it behind HTTPS. It needs a lasting disk for its SQLite
file, so serverless hosts such as Vercel won't work.

## Good to know

- There is a tracker for macOS only. Anything that can send the request in `CLAUDE.md` can report time too.
- Reading or a call without touching the computer counts only up to the idle limit (30 minutes by default).

## Licence

[MIT](LICENSE)
