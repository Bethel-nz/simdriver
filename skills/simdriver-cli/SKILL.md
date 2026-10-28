---
name: simdriver-cli
description: Drive an iOS simulator from the shell with the simdriver CLI. Use for interactive simulator testing, numbered accessibility snapshots, screenshots, taps, forms, gestures, app controls, and notification flows. For reusable Node or Bun workflow tests, use the simdriver package skill.
license: MIT
---

# simdriver CLI

Read the simulator's current screen, act on observed elements, and verify the result.
Use the CLI for shell-driven interaction. The companion `simdriver` skill covers
the Node/Bun package and reusable programmatic workflow tests.

## Setup and device selection

Requires macOS on Apple Silicon, Xcode 27.x, and an iOS simulator runtime.

- CLI installation: `cargo install simdriver-cli` (the executable is `simdriver`).
- Installing this skill installs instructions, not the native simulator driver.
- List devices with `simdriver devices --json`. Select the requested device, or the
  only booted device. Pass its UDID after the command on subsequent calls.
- If the selected device is shut down, boot it explicitly with
  `simdriver boot <udid>`. There is no implicit boot.
- A missing runtime, helper, or unavailable input connection is an environment
  blocker. Report the actual error; keep troubleshooting within the requested task.

```sh
simdriver devices --json
simdriver apps --udid <udid> --json
simdriver agent snapshot --udid <udid> --json --image /tmp/simdriver-screen.png
```

Read the element list and, when needed, inspect the annotated image. Element refs
such as `e4` refer to that snapshot and are revalidated against the live screen
before each touch. The CLI remembers refs per device between commands.

## Observe, act, verify

1. Take a fresh snapshot before choosing a target.
2. Use an unambiguous label or a numbered ref from that snapshot.
3. Batch a known sequence in one `agent steps` call. It stops at the first failure
   and returns a report with `ok`, `completed`, `failed`, and a trailing snapshot.
4. Read the failure and trailing snapshot before deciding what to do next. Take a
   fresh snapshot after actions to verify the requested state.

```sh
simdriver agent tap e4 --udid <udid>
simdriver agent steps '[
  {"action":"launch","bundleId":"com.example.app"},
  {"action":"fill","target":"Email","value":"user@example.com"},
  {"action":"tap","target":"Sign in"},
  {"action":"waitFor","text":"Welcome","timeoutMs":5000}
]' --udid <udid>
simdriver agent snapshot --udid <udid> --json
```

- Prefer `fill` to tap-and-type: it checks that the value committed. Use
  `"secret": true` for passwords so reports redact the value.
- On `stale`, `covered`, `not-found`, or `ambiguous`, refresh the snapshot and choose
  a current target. A refused touch has not changed the screen.
- Use `waitFor` for an expected state. Snapshots already wait for settling; avoid
  adding arbitrary sleeps before them.
- For a canvas without useful accessibility elements, take a snapshot with
  `--grid` and use a cell such as `C4`. For small targets use `@x,y` in screen points.
  Raw Node pointer coordinates use normalized 0..1 positions instead.
- `keyboardDismiss` verifies that the keyboard disappeared. If it cannot, use the
  app's observed controls rather than assuming dismissal succeeded.
- Stop at a concrete environment blocker or unavailable capability. Do not report
  a flow as complete from an attempted action or an intermediate screen.

## Screenshots and transitions

```sh
simdriver screenshot /tmp/simdriver-plain.png --udid <udid>
simdriver agent record --udid <udid> --out /tmp/simdriver-record -- tap "Save"
```

`screenshot` writes a plain PNG. `snapshot --image` writes an annotated PNG and
lists its elements. `agent record` captures timed stills around an action: inspect
the contact sheet first, then individual frames as needed. Read `ended`,
`settledMs`, and stream-health fields before interpreting an apparently still UI.
It is not a video recording or proof that no short transition was missed.

## Apps and simulator controls

Use simdriver for supported device operations so they target the same UDID:

```sh
simdriver launch <bundle-id> --udid <udid>
simdriver terminate <bundle-id> --udid <udid>
simdriver open-url 'example://screen' --udid <udid>
simdriver set appearance dark --udid <udid>
simdriver set location 6.5244 3.3792 --udid <udid>
simdriver set permission grant photos <bundle-id> --udid <udid>
simdriver notify <bundle-id> '{"aps":{"alert":{"title":"Done","body":"Finished"}}}' --udid <udid>
```

More commands, gestures, recording options, and error handling are in the
[CLI reference](references/cli.md). Read that reference when the task needs them.

`reset app-data <bundle-id>` terminates the app and erases its data container;
`reset keychain` clears the whole simulator keychain. Use these only when the
user's requested setup includes the corresponding data loss.

For operations simdriver does not expose, such as installing a build, creating a
device, adding media, or streaming system logs, use the appropriate Xcode tooling
with the same explicit UDID. Refresh the snapshot afterward. Physical devices,
Android, biometric simulation, device rotation, and three-finger gestures are not
covered by this skill.

## Known limitations

- On Xcode 27.1, non-ASCII pasteboard delivery may fail even when the pasteboard
  contains the text. Treat a failed/unverified `fill` as a failure and inspect the
  actual field value.
- HID typing depends on the simulator's hardware-keyboard connection setting.
- UI state, keyboard coverage, and refs can change between actions. A successful
  command alone does not establish the requested visible outcome.
