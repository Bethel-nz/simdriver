---
name: simdriver
description: Automate iOS simulators programmatically with the simdriver Node/Bun package. Use for reusable workflow tests, JavaScript or TypeScript test harnesses, persistent simulator sessions, or embedding live simulator frames in a Node or Electron application. For one-off shell interaction, use simdriver-cli.
license: MIT
---

# simdriver Node/Bun API

Build repeatable simulator workflows with `Driver` and its agent layer. Prefer the
package API when writing tests, integrating with an application, or keeping one
simulator session alive across multiple calls. The companion `simdriver-cli` skill
covers shell commands.

## Runtime and setup

Requires macOS on Apple Silicon, Xcode 27.x with an iOS simulator runtime, and
Node 20+, Bun, or an Electron main process. Install the `simdriver` npm package in
the project (`npm install simdriver`, or `bun add simdriver`). Installing this skill
only installs instructions.

Use `listDevices()` to select the requested UDID, or the only booted device. Keep
that same UDID throughout a flow. Boot a shut-down device explicitly with
`boot(udid)` when starting it is part of the task; `Driver.start()` does not boot it.

A missing helper/runtime or unavailable input connection is an environment blocker.
Report the actual error and keep troubleshooting within the requested task. A
signed host that refuses the native addon may need a standalone Node/Bun process
instead of that host's REPL.

## One driver, one device, one lifecycle

```javascript
import { Driver, listDevices } from 'simdriver';

const devices = listDevices();
const booted = devices.filter((device) => device.state === 'Booted');
const udid = process.env.SIMDRIVER_UDID
  ?? (booted.length === 1 ? booted[0].udid : undefined);
if (!udid) throw new Error('Choose a simulator with SIMDRIVER_UDID');
const device = devices.find((item) => item.udid === udid);
if (!device || device.state !== 'Booted') {
  throw new Error('The selected simulator must be booted');
}

const driver = await Driver.start({ udid }, () => {});
const agent = driver.agent();
const snapshot = await agent.snapshot({ image: true });
console.log(snapshot.text);
// Inspect the text/image, then continue this session with the flow below.
```

Keep one live driver per device per process. `stop()` is terminal and idempotent;
call it when the session or test suite finishes, not after every action. A
persistent REPL can retain `driver` and `agent` until the task is complete.

## Author a workflow

- Start from a fresh `agent.snapshot()` and use observed labels or numbered refs
  such as `e4`. Refs are revalidated before touching; refresh after a refusal or an
  unexpected screen change.
- Use `agent.steps([...])` for a known sequence. It stops at the first failed step
  and returns `ok`, `completed`, `failed`, and a trailing snapshot. Inspect these;
  a resolved Promise alone does not mean the flow passed.
- Prefer `fill` for text fields; it verifies the committed value. Mark passwords
  with `secret: true` to redact them from reports.
- Use `waitFor` for expected UI states rather than arbitrary sleeps. Take a fresh
  snapshot after actions and verify the requested outcome.
- When accessibility elements are unavailable, request a grid snapshot. Grid refs
  and `@x,y` use screen points; raw `driver.tap` and pointer methods use normalized
  0..1 coordinates.
- Capture a screenshot or `agent.record()` when a transition needs visual
  inspection. Recording produces sampled stills, not video or a complete frame log.

```javascript
try {
  const report = await agent.steps([
    { action: 'launch', bundleId: 'com.example.app' },
    { action: 'fill', target: 'Email', value: 'user@example.com' },
    { action: 'tap', target: 'Sign in' },
    { action: 'waitFor', text: 'Welcome', timeoutMs: 5000 },
  ]);
  if (!report.ok) throw new Error(JSON.stringify(report.failed));
  const finalScreen = await agent.snapshot();
  console.log(finalScreen.text);
} finally {
  driver.stop();
}
```

Replace the example bundle and labels with the target app's observed UI.

## Reusable workflow tests

Read [workflow tests](references/workflow-tests.md) when creating a test harness.
It includes a complete `node:test` example with explicit device selection, shared
setup/cleanup, result assertions, and failure screenshots. The same lifecycle
works with Bun or other test runners.

Do not run concurrent suites against the same device. Give each parallel worker
its own UDID, or serialize the suite. Reset app data or the simulator keychain only
when the requested test setup includes that data loss.

Read [API and step reference](references/api.md) for signatures, gestures,
recording, apps, permissions, and error codes. Use APIs documented there or in the
installed package's `simdriver-controls.md`.

## Limits

- Xcode 27.1 may fail to deliver non-ASCII text through the simulator pasteboard;
  treat an unverified `fill` as a failure and inspect the actual field value.
- HID typing depends on the simulator's hardware-keyboard connection setting.
- Physical devices, Android, biometric simulation, device rotation, and gestures
  with three or more fingers are not covered.
- Installing builds or creating devices needs Xcode tooling. Use the same UDID and
  refresh the snapshot afterward. Do not claim a test passed until its actual UI
  assertions succeed.
