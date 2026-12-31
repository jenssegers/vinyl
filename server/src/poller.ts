import EventEmitter from 'node:events';
import { consola } from 'consola';
import type { Display, Track } from '../../shared/display.ts';
import { config } from './config.ts';
import { setScreen } from './screen.ts';
import { type Device, getPlayback, type Playback } from './spotify/client.ts';
import { SpotifyError } from './spotify/errors.ts';

const POLL_INTERVAL_MS = 2000;
const MAX_BACKOFF_MS = 60_000;

/** Poll sooner after a playback command, so the display catches up with the touch. */
const POLL_AFTER_COMMAND_MS = 400;

/** Show the error on screen after this many failures in a row. */
const ERROR_THRESHOLD = 3;

/** How long the record stays on screen after Spotify pauses. */
const PAUSE_TO_OFF_MS = 10_000; // 10 seconds

/** How long the clock stays up after the last touch. */
const CLOCK_TO_OFF_MS = 5 * 60_000; // 5 minutes

const log = consola.withTag('poller');

/** Polls Spotify and turns what it reports into the `Display`, switching the screen to match. */
export class Poller extends EventEmitter<{ change: [Display] }> {
  private display: Display = { kind: 'off' };
  private isRunning = false;
  private isPolling = false;
  private pollTimer: NodeJS.Timeout | null = null;
  private pollRequested = false;
  private consecutiveFailures = 0;
  private pausedAt = 0;
  private clockUntil = 0;
  private lastLoggedDevice: string | null | undefined = undefined;

  start(): void {
    this.isRunning = true;
    void this.poll();
  }

  stop(): void {
    this.isRunning = false;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  getState(): Display {
    return this.display;
  }

  /**
   * The screen may still be on from before vinyl started, so blank it once the page is up. Not
   * sooner: Chromium loses fullscreen for good, and shows its address bar, when the output goes
   * off while it starts (reproduced on Chromium 156 with labwc 0.9.8, 0.7s after launch).
   */
  pageConnected(): void {
    if (this.display.kind === 'off') setScreen('off');
  }

  /** A touch on the dark screen shows the clock for a while; another touch keeps it up longer. */
  wake(): void {
    if (!this.isIdle) return;

    this.clockUntil = Date.now() + CLOCK_TO_OFF_MS;
    this.showClock();
  }

  /** No record or error on screen: it's dark, or shows the clock. */
  private get isIdle(): boolean {
    return this.display.kind === 'off' || this.display.kind === 'clock';
  }

  refreshSoon(): void {
    // A poll in flight may have read the state from before the command, so poll again after it.
    if (this.isPolling) {
      this.pollRequested = true;
      return;
    }

    this.scheduleNextPoll(POLL_AFTER_COMMAND_MS);
  }

  private scheduleNextPoll(delayMs: number): void {
    if (!this.isRunning) return;

    // Replace any pending poll, so only one chain of polls ever runs.
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = setTimeout(() => void this.poll(), delayMs);
  }

  private async poll(): Promise<void> {
    this.isPolling = true;
    this.pollRequested = false;

    // Only failures of the Spotify call count towards the error state, not bugs in `show`.
    const nextPollMs = await getPlayback().then(
      (playback) => {
        this.consecutiveFailures = 0;
        this.show(playback);
        return POLL_INTERVAL_MS;
      },
      (error: unknown) => this.recordFailure(error),
    );

    this.isPolling = false;
    this.scheduleNextPoll(this.pollRequested ? POLL_AFTER_COMMAND_MS : nextPollMs);
  }

  private show(playback: Playback | null): void {
    this.logDevice(playback?.device ?? null);

    if (!playback || !isAllowedDevice(playback.device)) this.showIdle();
    else if (playback.isPlaying) this.showPlaying(playback.track);
    else this.showPaused(playback.track);
  }

  /** Returns how long to back off before the next poll. */
  private recordFailure(error: unknown): number {
    log.error(error);
    this.consecutiveFailures++;
    const backoffMs = Math.min(POLL_INTERVAL_MS * 2 ** this.consecutiveFailures, MAX_BACKOFF_MS);

    // A failure or two is usually a blip, so the display keeps what it shows.
    if (this.consecutiveFailures < ERROR_THRESHOLD) return backoffMs;

    log.warn(
      `spotify polling failed ${this.consecutiveFailures}x, retrying in ${Math.round(backoffMs / 1000)}s`,
    );
    // An outage passes by itself, so it doesn't light up a dark screen, e.g. at night. A clock
    // still times out as usual.
    if (this.isIdle && isOutage(error)) this.showIdle();
    else this.showError(describeFailure(error));
    return backoffMs;
  }

  private showError(message: string): void {
    if (this.display.kind === 'error' && this.display.message === message) return;

    if (this.display.kind !== 'error') log.warn(`surfacing error to display: ${message}`);
    setScreen('on');
    this.update({ kind: 'error', message });
  }

  private showPlaying(track: Track): void {
    if (this.display.kind === 'playing' && this.display.track.id === track.id) return;

    setScreen('on');
    this.update({ kind: 'playing', track });
  }

  private showPaused(track: Track): void {
    // A paused track that sits in Spotify's player while the display is idle doesn't bring the
    // record back. It still counts as idle, so a clock times out as usual.
    if (this.isIdle) {
      this.showIdle();
      return;
    }

    // A pause keeps the record on screen for a while, counted from when playback first paused.
    if (this.display.kind !== 'paused') {
      this.pausedAt = Date.now();
    } else if (Date.now() - this.pausedAt >= PAUSE_TO_OFF_MS) {
      this.showIdle();
      return;
    } else if (this.display.track.id === track.id) {
      return;
    }

    setScreen('on');
    this.update({ kind: 'paused', track });
  }

  /**
   * Nothing to show: the clock while a touch keeps it up, otherwise a blank screen. Checked on
   * each poll, so the clock goes off up to one poll interval late.
   */
  private showIdle(): void {
    if (Date.now() < this.clockUntil) this.showClock();
    else this.showOff();
  }

  private showClock(): void {
    if (this.display.kind === 'clock') return;

    setScreen('on');
    this.update({ kind: 'clock' });
  }

  private showOff(): void {
    if (this.display.kind === 'off') return;

    setScreen('off');
    this.update({ kind: 'off' });
  }

  private update(display: Display): void {
    this.display = display;
    this.emit('change', display);
  }

  private logDevice(device: Device | null): void {
    const description = device ? `${device.name} (${device.type}, id=${device.id})` : null;
    if (description === this.lastLoggedDevice) return;

    log.info('active device:', description ?? '<none>');
    this.lastLoggedDevice = description;
  }
}

/** Unset `VINYL_ALLOWED_DEVICES` allows every device; otherwise the name or id must match one. */
function isAllowedDevice(device: Device | null): boolean {
  if (config.allowedDevices.length === 0) return true;
  if (!device) return false;

  const name = device.name.toLowerCase();
  const id = device.id?.toLowerCase();
  return config.allowedDevices.some((allowed) => name.includes(allowed) || id?.includes(allowed));
}

/** Spotify or the network is down. Any other failure needs someone to look at it. */
function isOutage(error: unknown): boolean {
  if (error instanceof SpotifyError) {
    return error.reason === 'service-error' || error.reason === 'rate-limited';
  }

  return isTimeout(error) || error instanceof TypeError;
}

/** `AbortSignal.timeout` rejects with a TimeoutError. */
function isTimeout(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'TimeoutError';
}

/** The message on the error platter: short enough to fit the arc. */
function describeFailure(error: unknown): string {
  if (error instanceof SpotifyError) {
    switch (error.reason) {
      case 'not-connected':
        return 'Spotify not connected';
      case 'authorization-failed':
        return 'Spotify login expired';
      case 'rate-limited':
        return 'Spotify rate limit';
      case 'no-active-device':
      case 'service-error':
        return 'Spotify service error';
      default: {
        const unhandled: never = error.reason;
        return unhandled;
      }
    }
  }

  if (isTimeout(error)) return 'Connection timeout';
  // https://developer.mozilla.org/docs/Web/API/Window/fetch#exceptions
  if (error instanceof TypeError) return 'Network error';
  return 'Spotify unreachable';
}

export const poller = new Poller();
