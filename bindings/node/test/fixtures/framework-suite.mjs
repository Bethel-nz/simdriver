// Run by framework.test.ts in a child process: simdriver/test over a stand-in driver, so
// it needs no simulator. The suite fails on purpose; the parent checks the report.
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
let snapshots = 0;
const agent = {
  async snapshot() {
    snapshots++;
    return { text: snapshots < 3 ? 'e1 text "Loading"' : 'e1 button "Welcome"' };
  },
  async screenshot(path) {
    writeFileSync(path, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  },
};
const stub = {
  listDevices: () => [{ udid: 'SIM-1', state: 'Booted' }],
  Driver: { start: async (opts) => ({ udid: opts.udid, agent: () => agent, stop() {} }) },
};
const indexPath = require.resolve('../../index.js');
require.cache[indexPath] = { id: indexPath, filename: indexPath, loaded: true, exports: stub };

const { test, expect, configure } = require('../../test.js');
configure({ outputDir: process.env.OUT, expectTimeout: 3000 });

test('waits for the screen', async ({ agent, udid }) => {
  expect(udid).toBe('SIM-1');
  await expect(agent).toShow('welcome');
  await expect(agent).not.toShow(/Loading/);
});

let attempts = 0;
test('passes on its retry', { retries: 1 }, () => {
  attempts++;
  expect(attempts).toBe(2);
});

test('fails with a screenshot', () => {
  expect({ ok: false, completed: 1, failed: { index: 1, code: 'not-found', error: 'no Save' } }).toSucceed();
});

test.describe('group', () => {
  test.beforeEach(({ testInfo }) => testInfo.attach('note', { body: 'hello', contentType: 'text/plain' }));
  test('polls', async () => {
    let n = 0;
    await expect.poll(() => ++n, { timeout: 2000 }).toBeGreaterThan(2);
  });
});

test.skip('not run');
