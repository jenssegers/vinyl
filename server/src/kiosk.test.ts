import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { KioskWatchdog } from './kiosk.ts';

const TWO_MINUTES_MS = 120_000;

const restartBrowser = vi.fn();
let watchdog: KioskWatchdog;

beforeEach(() => {
  vi.useFakeTimers();
  restartBrowser.mockClear();
  watchdog = new KioskWatchdog(restartBrowser);
  watchdog.start();
});

afterEach(() => {
  watchdog.stop();
  vi.useRealTimers();
});

it('restarts the browser every 2 minutes until a page connects', () => {
  vi.advanceTimersByTime(TWO_MINUTES_MS - 1);
  expect(restartBrowser).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1 + TWO_MINUTES_MS);
  expect(restartBrowser).toHaveBeenCalledTimes(2);

  watchdog.pageOpened();
  vi.advanceTimersByTime(10 * TWO_MINUTES_MS);
  expect(restartBrowser).toHaveBeenCalledTimes(2);
});

it('restarts the browser when the last page stays away, not when it reloads', () => {
  // On a reload the new page can connect before the old connection closes.
  watchdog.pageOpened();
  watchdog.pageOpened();
  watchdog.pageClosed();
  vi.advanceTimersByTime(TWO_MINUTES_MS);
  expect(restartBrowser).not.toHaveBeenCalled();

  watchdog.pageClosed();
  vi.advanceTimersByTime(TWO_MINUTES_MS);
  expect(restartBrowser).toHaveBeenCalledTimes(1);
});
