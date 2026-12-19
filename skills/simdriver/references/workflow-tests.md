# Programmatic workflow tests

Use the npm package directly when the deliverable is a repeatable test rather than
a one-off simulator interaction. Read snapshots while authoring the test, then
encode a known flow using its actual labels and bundle ID.

## Example: Node's built-in test runner

Save as `test/simulator/account.test.mjs`. Replace the example Settings/Account
labels with the test app's observed UI. The simulator must already be booted and
the application installed.

```javascript
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Driver, listDevices } from 'simdriver';

let driver;
let agent;
let bundleId;

before(async () => {
  const udid = process.env.SIMDRIVER_UDID;
  bundleId = process.env.SIMDRIVER_BUNDLE_ID;
  assert.ok(udid, 'Set SIMDRIVER_UDID to the test device');
  assert.ok(bundleId, 'Set SIMDRIVER_BUNDLE_ID to the test app');
  const device = listDevices().find((item) => item.udid === udid);
  assert.equal(device?.state, 'Booted', 'Test device must be booted');
  driver = await Driver.start({ udid }, () => {});
  agent = driver.agent();
});

after(() => driver?.stop());

test('opens account settings', { timeout: 15000 }, async () => {
  const report = await agent.steps([
    { action: 'launch', bundleId },
    { action: 'tap', target: 'Settings' },
    { action: 'waitFor', text: 'Account', timeoutMs: 5000 },
  ]);

  if (!report.ok) {
    try {
      const directory = process.env.SIMDRIVER_ARTIFACT_DIR
        ?? 'test-artifacts/simdriver';
      await mkdir(directory, { recursive: true });
      await agent.screenshot(join(directory, 'account-settings-failed.png'));
    } catch (error) {
      console.error('Could not capture failure screenshot:', error);
    }
  }

  assert.equal(report.ok, true, JSON.stringify(report.failed));
  const finalScreen = await agent.snapshot();
  assert.match(finalScreen.text, /Account/i);
});
```

```sh
SIMDRIVER_UDID=<udid> SIMDRIVER_BUNDLE_ID=com.example.app \
  node --test test/simulator/account.test.mjs
```

For Bun, use `beforeAll`, `afterAll`, `test`, and `expect` from `bun:test` with the
same driver setup, action report checks, and final UI assertions. The driver does
not require a particular test runner.

## Example: `simdriver/test` (Playwright-style)

The package also ships `simdriver/test`, a thin layer over `node:test` that runs
under `node --test` and `bun test` alike. It starts one driver per process on the
selected simulator (`configure({ udid })`, else `SIMDRIVER_UDID`, else the only
booted one), hands it to each test, and adds retries, failure screenshots,
auto-retrying screen assertions, and a report.

```javascript
import { test, expect, configure } from 'simdriver/test';

configure({ retries: 1 }); // optional: timeout, expectTimeout, outputDir, screenshot

test.describe('account', () => {
  test.beforeEach(async ({ agent, bundleId }) => {
    await agent.steps([{ action: 'launch', bundleId }]);
  });

  test('opens account settings', async ({ agent }) => {
    expect(await agent.steps([{ action: 'tap', target: 'Settings' }])).toSucceed();
    await expect(agent).toShow('Account');        // retries snapshots for up to 5 s
    await expect(agent).not.toShow(/Sign in/i);
  });
});
```

- Fixtures: `{ driver, agent, udid, bundleId, testInfo }`. `bundleId` comes from
  `configure({ bundleId })` or `SIMDRIVER_BUNDLE_ID` and is not launched for you.
- `expect(value)` has the usual matchers (`toBe`, `toEqual`, `toContain`, `toMatch`,
  `toBeGreaterThan`, …, `.not`) plus `toSucceed()` for step reports.
  `expect(agent).toShow(text | RegExp, { timeout })` takes fresh snapshots until the
  screen matches (strings ignore case, like `waitFor`); `expect.poll(fn).toBe(x)`
  retries any getter. Snapshots taken by these assertions renumber refs.
- Per test: `test(title, { timeout, retries }, fn)`; `test.skip`, `test.beforeEach`,
  `test.afterEach` (runs after failures too); `testInfo.attach(name, { path | body })`.
- On failure, a screenshot and the snapshot text are saved; a failed capture is
  appended to the error, never in its place. A test that passes on a retry is
  reported `flaky`.
- The report goes to `SIMDRIVER_ARTIFACT_DIR` (default `test-artifacts/simdriver`):
  `index.html`, `report.json`, and the artifacts. Each test command keeps its results
  in `results/` and the report is rebuilt from all of them, so delete the directory
  for a report of one run only.

## Isolation and assertions

- Share one driver within a serial suite; stop it in teardown even after failures.
- Give parallel workers different simulator UDIDs. Two drivers controlling the
  same phone make test outcomes depend on timing and each other's app state.
- `launch` does not clear existing application state. Establish the required
  fixture through the app or a documented test setup. Clearing app data/keychain
  is destructive and must be part of the requested setup, not an implicit default.
- Assert the resulting UI and relevant report fields. An attempted tap, successful
  screenshot, or absence of a thrown exception is not a task-success assertion.
- Use fresh snapshots after navigation. Do not hard-code element refs across test
  runs; labels or observed identifiers are more suitable for a repeatable flow.
- Failure artifact capture should preserve the original failure rather than mask
  it with a secondary screenshot error.
- For motion or transient state, use `agent.record()` and inspect its timing and
  stream-health fields. A sampled recording cannot prove every frame was captured.
- Report whether the test actually ran against a simulator. Syntax checks and
  mocked tests alone do not establish a successful device workflow.
