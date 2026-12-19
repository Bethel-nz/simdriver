// simdriver/test: runs test/fixtures/framework-suite.mjs in a child process (Bun or Node,
// whichever runs this file) and checks the report it writes. No simulator needed.
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from './runner.ts';

const here = dirname(fileURLToPath(import.meta.url));

describe('simdriver/test', () => {
  test('runs tests with fixtures, retries, assertions and a report', () => {
    const out = mkdtempSync(join(tmpdir(), 'simdriver-report-'));
    try {
      const suite = join(here, 'fixtures', 'framework-suite.mjs');
      const args = process.versions.bun ? ['test', suite] : ['--test', suite];
      // Without NODE_TEST_CONTEXT: under `node --test` it would make the child report to us.
      const { NODE_TEST_CONTEXT: _, ...env } = process.env;
      const run = spawnSync(process.execPath, args, { env: { ...env, OUT: out }, encoding: 'utf8' });
      expect(run.status).toBe(1); // one test fails on purpose

      const report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'));
      const byTitle = Object.fromEntries(report.map((r: any) => [r.titlePath.join(' > '), r]));
      expect(byTitle['waits for the screen'].status).toBe('passed');
      expect(byTitle['passes on its retry'].status).toBe('flaky');
      expect(byTitle['passes on its retry'].retries).toBe(1);
      expect(byTitle['not run'].status).toBe('skipped');

      const failed = byTitle['fails with a screenshot'];
      expect(failed.status).toBe('failed');
      expect(failed.error.includes('not-found')).toBe(true);
      const shot = failed.attachments.find((a: any) => a.name === 'screenshot');
      expect(existsSync(shot.path)).toBe(true);

      const grouped = byTitle['group > polls'];
      expect(grouped.status).toBe('passed');
      expect(readFileSync(grouped.attachments[0].path, 'utf8')).toBe('hello');

      expect(readFileSync(join(out, 'index.html'), 'utf8').includes('fails with a screenshot')).toBe(true);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});
