import { execFile } from 'node:child_process';
import { consola } from 'consola';
import { config } from './config.ts';

/** Well above the time Chromium takes to start and open the page, or it would never get there. */
const PAGE_MISSING_MS = 2 * 60_000;

const log = consola.withTag('kiosk');

/**
 * Restarts the browser when no page has been connected for a while. Chromium keeps running after
 * its page crashes ("Aw, Snap!"), and there is no keyboard to reload it.
 */
export class KioskWatchdog {
  private readonly restartBrowser: () => void;
  private openPages = 0;
  private timer: NodeJS.Timeout | undefined;

  constructor(restartBrowser: () => void) {
    this.restartBrowser = restartBrowser;
  }

  start(): void {
    this.stop();
    this.timer = setInterval(this.restartBrowser, PAGE_MISSING_MS);
  }

  stop(): void {
    clearInterval(this.timer);
  }

  pageOpened(): void {
    this.openPages++;
    this.stop();
  }

  pageClosed(): void {
    this.openPages--;
    if (this.openPages === 0) this.start();
  }
}

/** Ends Chromium's main process, the oldest one; `pi/launch-browser.sh` starts it again. */
function restartChromium(): void {
  // Off the Pi this would close the developer's own browser.
  if (config.fakeScreen) return;

  execFile('pkill', ['--oldest', '--exact', 'chromium'], (error) => {
    // pkill fails when no Chromium runs, e.g. before the first reboot after installing.
    if (!error) log.warn('no page connected, restarted the browser');
  });
}

export const kioskWatchdog = new KioskWatchdog(restartChromium);
