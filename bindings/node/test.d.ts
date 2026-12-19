/* Hand-written to match test.js. */
/* eslint-disable */
import type { Agent, Driver, StartOpts } from './index'

export type Attachment = { name: string; path: string; contentType: string }

export interface TestInfo {
  title: string
  titlePath: string[]
  /** 0 for the first attempt, then 1, 2, … for retries. */
  retry: number
  /** Where screenshots, attachments and the report go. */
  outputDir: string
  attachments: Attachment[]
  /** Add a file, or a body written for you, to this test's report entry. */
  attach(name: string, options: { path?: string; body?: string | Buffer; contentType?: string }): void
}

export interface Fixtures {
  /** The process's shared driver on the selected simulator. */
  driver: Driver
  /** `driver.agent()`: refs carry across tests in this process. */
  agent: Agent
  udid: string
  /** `configure({ bundleId })`, else `SIMDRIVER_BUNDLE_ID`. Not launched for you. */
  bundleId: string | undefined
  testInfo: TestInfo
}

export type TestOptions = { timeout?: number; retries?: number }
type TestFn = (fixtures: Fixtures) => void | Promise<void>

export interface TestApi {
  (title: string, fn: TestFn): void
  (title: string, options: TestOptions, fn: TestFn): void
  describe(title: string, fn: () => void): void
  skip(title: string, fn?: TestFn): void
  beforeEach(fn: TestFn): void
  afterEach(fn: TestFn): void
}
export declare const test: TestApi

export interface Config {
  /** Simulator to drive; else `SIMDRIVER_UDID`, else the only booted one. */
  udid?: string
  bundleId?: string
  /** Per test, in ms (default 30000). */
  timeout?: number
  /** Default wait for retrying assertions, in ms (default 5000). */
  expectTimeout?: number
  /** Extra attempts after a failure (default 0). A test that passes on a retry is reported flaky. */
  retries?: number
  /** `only-on-failure` (default) or `off`. */
  screenshot?: 'only-on-failure' | 'off'
  /** Default `SIMDRIVER_ARTIFACT_DIR`, else `test-artifacts/simdriver`. */
  outputDir?: string
  /** Passed to `Driver.start` (udid is set from the selection above). */
  startOptions?: Omit<StartOpts, 'udid'>
}
export declare function configure(options: Config): void

export interface Matchers<R> {
  toBe(expected: unknown): R
  toEqual(expected: unknown): R
  toBeTruthy(): R
  toBeFalsy(): R
  toBeNull(): R
  toBeDefined(): R
  toContain(item: unknown): R
  toMatch(expected: string | RegExp): R
  toHaveLength(n: number): R
  toBeGreaterThan(n: number): R
  toBeGreaterThanOrEqual(n: number): R
  toBeLessThan(n: number): R
  toBeLessThanOrEqual(n: number): R
  /** A steps report succeeded; the failure names the step, its code and error. */
  toSucceed(): R
}

export interface ScreenMatchers {
  /** Retries snapshots until the visible text contains `text` (ignoring case) or matches the RegExp. */
  toShow(text: string | RegExp, options?: { timeout?: number }): Promise<void>
}

export declare function expect<T>(
  actual: T,
): (T extends Agent | Driver ? Matchers<void> & ScreenMatchers : Matchers<void>) & {
  not: T extends Agent | Driver ? Matchers<void> & ScreenMatchers : Matchers<void>
}
export declare namespace expect {
  function poll(get: () => unknown, options?: { timeout?: number }): Matchers<Promise<void>> & { not: Matchers<Promise<void>> }
}
