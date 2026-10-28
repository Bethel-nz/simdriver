# simdriver CLI reference

Control apps on the user's iOS simulator by reading or operating the screen, one command at a time. `simdriver` is the one tool for the simulator: the screen, input, deep links, apps, permissions, notifications, location, appearance, status bar, clipboard, and app data all go through it, so every action targets the same device (`--udid`, not whichever is "booted") and a flow stays in one `steps` run. Reach for `xcrun simctl` only for what simdriver does not do (see "Not covered" below).

### Use simdriver instead of `xcrun simctl`

| Instead of | Use |
|---|---|
| `simctl openurl booted <url>` (deep links, universal links, `https://`) | `simdriver open-url <url>`, or `{ "action": "openUrl", "url": … }` inside `steps` followed by a `waitFor` |
| `simctl launch` / `terminate` | `simdriver launch <bundle>` / `terminate <bundle>` |
| `simctl listapps` | `simdriver apps` |
| `simctl io booted screenshot` | `simdriver screenshot [path]` (plain PNG), or `simdriver agent snapshot --image shot.png` (annotated, elements listed too) |
| `simctl privacy … grant/revoke/reset` | `simdriver set permission …` |
| `simctl push` | `simdriver notify <bundle> '<aps-json>'` |
| `simctl location … set` | `simdriver set location <lat> <lon>` |
| `simctl ui … appearance` / `content_size` | `simdriver set appearance …` / `set content-size …` |
| `simctl status_bar … override/clear` | `simdriver set status-bar override` / `clear` |
| `simctl pbcopy` / `pbpaste` | `simdriver clipboard set` / `clipboard get` |
| `simctl keychain … reset`, wiping an app's data container | `simdriver reset keychain` / `reset app-data <bundle>` |
| `simctl list devices`, `boot`, `shutdown` | `simdriver devices`, `boot <udid>`, `shutdown <udid>` |

**Not covered — use `xcrun simctl` for these:** installing or uninstalling a build (`simctl install <udid> <path.app>`, `uninstall`), creating, erasing or cloning devices, adding photos/videos (`addmedia`), streaming device logs (`simctl spawn <udid> log stream …`), and recording video (to see what a step does frame by frame, use `simdriver agent record` — stills, not video). After any of them, take a fresh `simdriver agent snapshot` before touching the screen.

- Every command starts its own driver and exits; no daemon to manage. Refs (`e4`) from the last snapshot are remembered per device between calls (`~/.cache/simdriver/`), so `snapshot` then `tap e4` work as separate commands.
- A target is a ref from the last snapshot (`e4`), a label on screen (`"Log in"`), a grid cell (`C4`, tapped at its centre: about 67 pt square on a phone), or an exact point `@x,y` in screen points (`@201,816`) for anything smaller or straddling two cells. Refs are re-validated against the live screen right before the touch: a stale, covered, or gone ref is refused without touching.
- Do not parse the human output when `--json` exists; do not screenshot and eyeball what a snapshot already lists.
- `--udid` picks the simulator; the default is the only booted one, and an ambiguous case lists the candidates. `--fresh` ignores the remembered snapshot.
- `simdriver screenshot` is the plain screen as it is now (no boxes, no grid, no settle wait; needs 0.2.1+); `--image <path>` is the annotated one from the agent layer. `steps`' `screenshot` and `screenshotElement` shots are written as PNG files; their paths appear in the output.
- Destructive commands say what they destroy (`reset app-data`, `reset keychain`); never run them as setup without checking that a clean slate is really wanted.

## Commands

```sh
simdriver devices                                # Booted first.
simdriver boot <udid>
simdriver shutdown <udid>
simdriver apps                                   # Installed apps, bundle ids included.
simdriver screenshot [<path>] [--json]           # Plain PNG, no annotations. <path>: a file, or a
                                                 # directory to name one in (default
                                                 # ~/.cache/simdriver/shots/). Prints the path.

# The screen, through the agent layer.
simdriver agent snapshot [--settle-ms N] [--grid] [--cols N] [--image <path>] [--json]
simdriver agent tap <target> [--expect <text>]
simdriver agent steps '<json | @file>'
simdriver agent record [--time 5s] [--idle-ms 400] [--full] [--fps 30] [--max-frames 24] [--out <dir>] [-- tap <target> | -- steps '<json | @file>']

# Apps and simulator state.
simdriver launch <bundle>
simdriver terminate <bundle>
simdriver open-url <url>
simdriver clipboard get
simdriver clipboard set <text>
simdriver set permission <grant|revoke|reset> <service> <bundle>   # services: all, calendar,
simdriver set content-size <size>                                  # contacts, contacts-limited,
simdriver set appearance <light|dark>                              # location, location-always,
simdriver set location <lat> <lon>                                 # media-library, microphone,
simdriver set status-bar <override|clear>                          # motion, photos, photos-add,
simdriver notify <bundle> '<aps-json>'                             # reminders, siri
simdriver reset app-data <bundle>
simdriver reset keychain
```

Steps are the same actions the simdriver agent layer takes everywhere, as a JSON array; unknown fields fail the run. The ones you will use most:

```json
[
  { "action": "launch", "bundleId": "com.example.app" },
  { "action": "fill", "target": "Email", "value": "user@example.com" },
  { "action": "tap", "target": "Sign in" },
  { "action": "waitFor", "text": "Welcome", "timeoutMs": 5000 }
]
```

The rest: `doubleTap`, `longPress{ms}`, `type{value}`, `key{name: enter, backspace, cmd+a…}`, `press{button: home, lock, side, siri, volume-up, volume-down}`, `scroll{direction, target?}`, `swipe{from, to}`, `fling{direction}`, `drag{from, to}`, `pinch{scale}`, `rotate{degrees}`, `pan{dx, dy}`, `transform{dx, dy, scale, degrees}`, `back{mode: system|inApp}`, `appSwitcher`, `keyboardDismiss` (Done/close key, else Return, else a tap on empty space; fails with what it tried if the keyboard stays), `alert{op: get|wait|accept|dismiss}`, `openUrl{url}`, `terminate{bundleId}`, `setLocation{lat, lon}`, `appearance{appearance}`, `clipboardRead`, `clipboardWrite{text}`, `screenshot{path?}` (whole screen, plain; `path` writes it there, a file or a directory ending `/`), `screenshotElement{target}`, `record{timeMs?, idleMs?, fps?, maxFrames?, full?}` (first step only; see "Workflow").

## Workflow

After performing one or more actions, take a `snapshot` before deciding what to do next. This keeps you in the current screen and forces you to re-derive fresh refs from the latest text instead of reusing stale ones. The snapshot waits for the screen to settle internally; do not sleep before it.

- Prefer labels when they are unambiguous (`tap "Log in"`); use refs when two elements share a name, and expect a `stale`/`covered`/`not-found` refusal to mean: take a new snapshot, nothing was touched.
- Batch a deterministic run into one `steps` call; it executes in order, stops at the first failure, and returns the screen as it is where it stopped. Read the report's failed step and trailing snapshot before retrying.
- When the result shows up over time (a transition, a toast, a spinner, a stutter), record it: `simdriver agent record -- tap "Save"` (or `-- steps '<json>'`; with no `--` it just watches). Options: `--time` 5s default, max 30s (`5s`, `800ms`, bare ms), `--idle-ms` 400, `--fps` 30 (25-30), `--max-frames` 24 (2-32). It ends once the screen is still for `--idle-ms` after the actions finish; `--time` caps it, but actions still running then extend it (`extended`); `--full` records the whole time. It writes `sheet-1.png`, `frame-<n>-<t>ms.png` and `record.json` to `--out` (default `~/.cache/simdriver/records/<udid>-<time>/`) and prints the report; the manifest is its `record` field (`record.json` holds just that object), with `sheetFiles` first. `simdriver agent steps '[{"action":"record",…},…]'` writes the same files (same `--out` rules). An unwritable `--out` is refused before anything runs; if a write still fails, the files go to a temp dir named in the error (exit 1). View the sheet first, then the frames you need. Each tile is labelled `#<index> +<t>ms` and its border says when it was taken: grey before the actions, blue during, green after (a legend at the top repeats this). In the manifest read `ended` (`error` = stream lost, exit 1), `settledMs` (null = never settled), `health` (`gapsOver34ms`, `maxGapMs` = stutter). A stalled stream (the frame helper restarting) looks like a still screen, so it can read as `idle`/settled. A `record` step is valid only first in a `steps` run. It samples 25-30 frames a second, so a change shorter than ~33 ms can be missed: hold the state longer (a long press) or record again. Needs simdriver-cli 0.2.0 or newer (`cargo install simdriver-cli`).
- Use `waitFor` inside steps instead of sleeping between commands. A whole flow is one `steps` invocation, not a chain of taps.
- When a screen exposes no accessibility elements (games, maps, camera), pass `--grid` and address cells by name (`B3`).
- The `notify` payload is APNs JSON: `'{ "aps": { "alert": { "title": "Done", "body": "The export finished" } } }'`.

Exit codes: `0` success, `1` the action failed (the message names the refusal code), `2` usage. Failures print to stderr as `simdriver: <message>`; nothing touches the phone when a command exits `2`.

## Notes

- The remembered snapshot is per device, keyed by udid, under `~/.cache/simdriver/`. Deleting it (or `--fresh`) starts refs over at `e1`.
- `agent steps` prints its report as JSON always: `ok`, `completed`, the failed step, the trailing snapshot's elements, clipboard reads, alerts, and screenshot file paths. A failing run still prints the report and exits `1`.
- `tap --expect "label"` refuses without touching when the element no longer reads as expected.
- `set status-bar override` pins 9:41 with a full battery for clean screenshots; `clear` restores the live one.
- `reset app-data <bundle>` terminates the app and erases its data container; `reset keychain` empties the whole simulator's keychain. Both are for clean-slate setup when logging out inside the app is not enough.
- Biometric controls, device orientation, and three-or-more-finger gestures are not supported on the simulator.
