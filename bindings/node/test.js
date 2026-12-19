'use strict';
// simdriver/test: a Playwright-Test-style layer over node:test (Bun aliases node:test to
// bun:test, so the same file runs under `node --test` and `bun test`). It adds what the
// bare runners lack for simulator tests: a shared driver handed to each test as a
// fixture, retries, failure screenshots, auto-retrying screen assertions, and a JSON +
// HTML report. The driver itself stays runner-agnostic; this file only builds on it.
const nodeTest = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual, inspect } = require('node:util');

const config = {
  udid: undefined,
  bundleId: undefined,
  timeout: 30_000,
  expectTimeout: 5_000,
  retries: 0,
  screenshot: 'only-on-failure',
  outputDir: undefined,
  startOptions: {},
};

/** Settings for every test in this process; call before the tests run. */
function configure(options = {}) {
  Object.assign(config, options);
}

const outputDir = () =>
  path.resolve(config.outputDir ?? process.env.SIMDRIVER_ARTIFACT_DIR ?? 'test-artifacts/simdriver');

// --- the shared driver (one per process, like one Playwright worker per device) -------

let shared; // Promise<{ driver, agent, udid }>

function pickUdid(simdriver) {
  const wanted = config.udid ?? process.env.SIMDRIVER_UDID;
  const devices = simdriver.listDevices();
  if (wanted) {
    const device = devices.find((d) => d.udid === wanted);
    if (device?.state !== 'Booted') throw new Error(`simulator ${wanted} is not booted`);
    return wanted;
  }
  const booted = devices.filter((d) => d.state === 'Booted');
  if (booted.length !== 1) {
    throw new Error(
      `${booted.length} simulators are booted; set SIMDRIVER_UDID or configure({ udid }) to pick one`,
    );
  }
  return booted[0].udid;
}

function device() {
  shared ??= (async () => {
    const simdriver = require('./index.js');
    const udid = pickUdid(simdriver);
    const driver = await simdriver.Driver.start({ ...config.startOptions, udid }, () => {});
    process.once('exit', () => driver.stop());
    return { driver, agent: driver.agent(), udid };
  })();
  return shared;
}

// --- results and the report ------------------------------------------------------------

const results = [];
let reportHooked = false;

const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function htmlReport(all) {
  const counts = {};
  for (const r of all) counts[r.status] = (counts[r.status] ?? 0) + 1;
  const rows = all
    .map((r) => {
      const files = r.attachments
        .map((a) => {
          const href = esc(path.relative(outputDir(), a.path).split(path.sep).join('/'));
          return a.contentType === 'image/png'
            ? `<a href="${href}"><img src="${href}" alt="${esc(a.name)}"></a>`
            : `<a href="${href}">${esc(a.name)}</a>`;
        })
        .join(' ');
      const error = r.error ? `<pre>${esc(r.error)}</pre>` : '';
      return `<tr class="${r.status}"><td>${r.status}</td><td>${esc(r.titlePath.join(' › '))}${error}</td><td>${r.durationMs} ms</td><td>${r.retries}</td><td>${files}</td></tr>`;
    })
    .join('\n');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><title>simdriver test report</title>
<style>
body{font:14px system-ui,sans-serif;margin:24px;color:#222}
table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}
tr.failed td:first-child{color:#b00020}tr.passed td:first-child{color:#1b7f3b}tr.flaky td:first-child{color:#a36a00}tr.skipped td:first-child{color:#777}
pre{white-space:pre-wrap;background:#f6f6f6;padding:8px;margin:6px 0 0}img{max-height:240px;border:1px solid #ccc}
</style></head><body>
<h1>simdriver test report</h1>
<p>${Object.entries(counts).map(([k, v]) => `${v} ${esc(k)}`).join(' · ')} · ${new Date().toISOString()}</p>
<table><thead><tr><th>Status</th><th>Test</th><th>Time</th><th>Retries</th><th>Attachments</th></tr></thead>
<tbody>
${rows}
</tbody></table></body></html>
`;
}

// One results file per test command (node --test runs each file in its own process), so a
// rerun replaces its own results; the report is rebuilt from all of them on every exit.
function writeReport() {
  if (results.length === 0) return;
  const dir = outputDir();
  const key = Buffer.from(process.argv.slice(1).join(' ')).toString('base64url').slice(-40);
  const resultsDir = path.join(dir, 'results');
  fs.mkdirSync(resultsDir, { recursive: true });
  fs.writeFileSync(path.join(resultsDir, `${key}.json`), JSON.stringify(results, null, 2));
  const all = fs
    .readdirSync(resultsDir)
    .filter((f) => f.endsWith('.json'))
    .flatMap((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(resultsDir, f), 'utf8'));
      } catch {
        return [];
      }
    });
  fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(all, null, 2));
  fs.writeFileSync(path.join(dir, 'index.html'), htmlReport(all));
  process.stderr.write(`simdriver report: ${path.join(dir, 'index.html')}\n`);
}

function record(result) {
  results.push(result);
  if (!reportHooked) {
    reportHooked = true;
    process.once('exit', writeReport);
  }
}

// --- test, describe, hooks -------------------------------------------------------------

const scopes = [{ titles: [], beforeEach: [], afterEach: [] }];
const scope = () => scopes[scopes.length - 1];

const slug = (parts) =>
  parts.join('-').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120) || 'test';

function withTimeout(promise, ms, what) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function captureFailure(agent, testInfo) {
  // A failed capture is reported beside the original failure, never in its place.
  const base = path.join(testInfo.outputDir, slug([...testInfo.titlePath, testInfo.retry ? `retry${testInfo.retry}` : '']));
  try {
    await agent.screenshot(`${base}.png`);
    testInfo.attachments.push({ name: 'screenshot', path: `${base}.png`, contentType: 'image/png' });
  } catch (e) {
    testInfo.captureErrors.push(`failure screenshot could not be taken: ${e?.message ?? e}`);
  }
  try {
    const snap = await agent.snapshot({ settleMs: 0, image: false });
    fs.writeFileSync(`${base}.txt`, snap.text);
    testInfo.attachments.push({ name: 'snapshot', path: `${base}.txt`, contentType: 'text/plain' });
  } catch {
    // The screenshot above is the primary artifact; a missing snapshot text is fine.
  }
}

async function runAttempt(titlePath, fn, hooks, opts, retry) {
  const testInfo = {
    title: titlePath[titlePath.length - 1],
    titlePath,
    retry,
    outputDir: outputDir(),
    attachments: [],
    captureErrors: [],
    /** Add a file (or a Buffer/string body, written for you) to this test's report entry. */
    attach(name, { path: file, body, contentType = 'application/octet-stream' } = {}) {
      if (body !== undefined) {
        fs.mkdirSync(this.outputDir, { recursive: true });
        file = path.join(this.outputDir, `${slug([...titlePath, name])}${retry ? `-retry${retry}` : ''}`);
        fs.writeFileSync(file, body);
      }
      this.attachments.push({ name, path: path.resolve(file), contentType });
    },
  };
  let fixtures;
  let error;
  try {
    const { driver, agent, udid } = await device();
    fixtures = { driver, agent, udid, bundleId: config.bundleId ?? process.env.SIMDRIVER_BUNDLE_ID, testInfo };
    await withTimeout(
      (async () => {
        for (const hook of hooks.beforeEach) await hook(fixtures);
        await fn(fixtures);
      })(),
      opts.timeout ?? config.timeout,
      `test "${testInfo.title}"`,
    );
  } catch (e) {
    error = e;
  }
  if (fixtures) {
    for (const hook of hooks.afterEach) {
      try {
        await hook(fixtures);
      } catch (e) {
        error ??= e;
      }
    }
    if (error && config.screenshot !== 'off') {
      fs.mkdirSync(testInfo.outputDir, { recursive: true });
      await captureFailure(fixtures.agent, testInfo);
    }
  }
  return { error, attachments: testInfo.attachments, captureErrors: testInfo.captureErrors };
}

/**
 * A simulator test: `fn({ driver, agent, udid, bundleId, testInfo })`. Options:
 * `timeout` (ms, default 30000), `retries` (default from configure).
 */
function test(title, optsOrFn, maybeFn) {
  const [opts, fn] = typeof optsOrFn === 'function' ? [{}, optsOrFn] : [optsOrFn ?? {}, maybeFn];
  const titlePath = [...scope().titles, title];
  const hooks = {
    beforeEach: scopes.flatMap((s) => s.beforeEach),
    afterEach: scopes.flatMap((s) => s.afterEach).reverse(),
  };
  const timeout = opts.timeout ?? config.timeout;
  const retries = opts.retries ?? config.retries;
  // The runner's own timeout covers every attempt plus failure capture.
  nodeTest.test(title, { timeout: (timeout + 10_000) * (retries + 1) }, async () => {
    const started = Date.now();
    let attempt;
    let retry = 0;
    const attachments = [];
    for (;;) {
      attempt = await runAttempt(titlePath, fn, hooks, opts, retry);
      attachments.push(...attempt.attachments);
      if (!attempt.error || retry >= retries) break;
      retry++;
    }
    const status = attempt.error ? 'failed' : retry > 0 ? 'flaky' : 'passed';
    record({
      titlePath,
      status,
      durationMs: Date.now() - started,
      retries: retry,
      error: attempt.error
        ? [String(attempt.error.stack ?? attempt.error), ...attempt.captureErrors].join('\n')
        : null,
      attachments,
    });
    if (attempt.error) throw attempt.error;
  });
}

test.describe = (title, fn) => {
  nodeTest.describe(title, () => {
    scopes.push({ titles: [...scope().titles, title], beforeEach: [], afterEach: [] });
    try {
      fn();
    } finally {
      scopes.pop();
    }
  });
};

test.skip = (title) => {
  record({ titlePath: [...scope().titles, title], status: 'skipped', durationMs: 0, retries: 0, error: null, attachments: [] });
  nodeTest.test.skip(title, () => {});
};

/** Runs before each test in the enclosing describe (or file), with the test's fixtures. */
test.beforeEach = (fn) => scope().beforeEach.push(fn);
/** Runs after each test in the enclosing describe (or file), even when it failed. */
test.afterEach = (fn) => scope().afterEach.push(fn);

// --- expect ------------------------------------------------------------------------------

const fmt = (v) => inspect(v, { depth: 4, breakLength: Infinity });

// Each matcher returns [pass, message-when-positive, message-when-negated].
const matchers = {
  toBe: (a, w) => [Object.is(a, w), `expected ${fmt(a)} to be ${fmt(w)}`, `expected ${fmt(a)} not to be ${fmt(w)}`],
  toEqual: (a, w) => [isDeepStrictEqual(a, w), `expected ${fmt(a)} to equal ${fmt(w)}`, `expected ${fmt(a)} not to equal ${fmt(w)}`],
  toBeTruthy: (a) => [Boolean(a), `expected ${fmt(a)} to be truthy`, `expected ${fmt(a)} to be falsy`],
  toBeFalsy: (a) => [!a, `expected ${fmt(a)} to be falsy`, `expected ${fmt(a)} to be truthy`],
  toBeNull: (a) => [a === null, `expected ${fmt(a)} to be null`, `expected ${fmt(a)} not to be null`],
  toBeDefined: (a) => [a !== undefined, `expected value to be defined`, `expected ${fmt(a)} to be undefined`],
  toContain: (a, item) => [
    typeof a === 'string' ? a.includes(item) : Array.isArray(a) && a.includes(item),
    `expected ${fmt(a)} to contain ${fmt(item)}`,
    `expected ${fmt(a)} not to contain ${fmt(item)}`,
  ],
  toMatch: (a, re) => [
    typeof a === 'string' && (typeof re === 'string' ? a.includes(re) : re.test(a)),
    `expected ${fmt(a)} to match ${fmt(re)}`,
    `expected ${fmt(a)} not to match ${fmt(re)}`,
  ],
  toHaveLength: (a, n) => [a?.length === n, `expected length ${fmt(a?.length)} to be ${n}`, `expected length not to be ${n}`],
  toBeGreaterThan: (a, n) => [a > n, `expected ${fmt(a)} > ${n}`, `expected ${fmt(a)} not > ${n}`],
  toBeGreaterThanOrEqual: (a, n) => [a >= n, `expected ${fmt(a)} >= ${n}`, `expected ${fmt(a)} not >= ${n}`],
  toBeLessThan: (a, n) => [a < n, `expected ${fmt(a)} < ${n}`, `expected ${fmt(a)} not < ${n}`],
  toBeLessThanOrEqual: (a, n) => [a <= n, `expected ${fmt(a)} <= ${n}`, `expected ${fmt(a)} not <= ${n}`],
  /** A steps report (or anything with `ok`) that succeeded; the failure names the step. */
  toSucceed: (a) => [
    a?.ok === true,
    `expected steps to succeed, but step ${a?.failed?.index} failed (${a?.failed?.code}): ${a?.failed?.error}`,
    `expected steps to fail, but all ${a?.completed} completed`,
  ],
};

const fail = (message, actual, expected, operator) => {
  const error = new assert.AssertionError({ message, actual, expected, operator });
  Error.captureStackTrace?.(error, fail);
  return error;
};

function syncMatchers(actual, negated) {
  const out = {};
  for (const [name, m] of Object.entries(matchers)) {
    out[name] = (...args) => {
      const [pass, msg, notMsg] = m(actual, ...args);
      if (pass === negated) throw fail(negated ? notMsg : msg, actual, args[0], name);
    };
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Re-evaluates `get` until the matcher holds or the timeout passes (Playwright's retrying).
async function retrying(get, check, timeout, describeLast) {
  const deadline = Date.now() + timeout;
  const intervals = [100, 250, 500, 1000];
  let i = 0;
  let last;
  for (;;) {
    try {
      const value = await get();
      const [ok, message] = check(value);
      if (ok) return;
      last = { value, message };
    } catch (e) {
      last = { error: e };
    }
    if (Date.now() >= deadline) {
      const why = last.error ? `last attempt threw: ${last.error.message}` : last.message;
      throw fail(`${why} (after ${timeout} ms)${describeLast ? describeLast(last.value) : ''}`, last.value, undefined, 'poll');
    }
    await sleep(Math.min(intervals[Math.min(i++, intervals.length - 1)], Math.max(0, deadline - Date.now())));
  }
}

function pollMatchers(get, opts, negated) {
  const timeout = opts.timeout ?? config.expectTimeout;
  const out = {};
  for (const [name, m] of Object.entries(matchers)) {
    out[name] = (...args) =>
      retrying(get, (v) => {
        const [pass, msg, notMsg] = m(v, ...args);
        return [pass !== negated, negated ? notMsg : msg];
      }, timeout);
  }
  return out;
}

const snapshotText = (agent) => async () => (await agent.snapshot({ settleMs: 250, image: false })).text;
const textHas = (text, want) =>
  typeof want === 'string' ? text.toLowerCase().includes(want.toLowerCase()) : want.test(text);
const tail = (text) => (text === undefined ? '' : `\nlast snapshot:\n${text.length > 2000 ? `${text.slice(0, 2000)}…` : text}`);

// Screen assertions on an Agent (or a Driver, through its agent): they take snapshots
// until the screen matches, so they wait out navigation and animations.
function screenMatchers(target, negated) {
  const agent = typeof target.snapshot === 'function' ? target : target.agent();
  const get = snapshotText(agent);
  return {
    /** Visible text contains `text` (ignoring case, like `waitFor`) or matches a RegExp. */
    toShow: (text, opts = {}) =>
      retrying(get, (t) => [
        textHas(t, text) !== negated,
        negated ? `expected the screen not to show ${fmt(text)}` : `expected the screen to show ${fmt(text)}`,
      ], opts.timeout ?? config.expectTimeout, tail),
  };
}

function expect(actual) {
  const screen = actual && (typeof actual.snapshot === 'function' || typeof actual.agent === 'function');
  const build = (negated) => ({ ...syncMatchers(actual, negated), ...(screen ? screenMatchers(actual, negated) : {}) });
  return Object.assign(build(false), { not: build(true) });
}

/** `await expect.poll(() => value, { timeout }).toBe(x)`: retries the getter until it matches. */
expect.poll = (get, opts = {}) => Object.assign(pollMatchers(get, opts, false), { not: pollMatchers(get, opts, true) });

exports.test = test;
exports.expect = expect;
exports.configure = configure;
