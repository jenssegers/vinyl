import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import { consola } from 'consola';
import { config } from './config.ts';

/** The Waveshare panel's output name in `wlr-randr`. */
const OUTPUT_NAME = 'HDMI-A-1';

/**
 * The panel is mounted upside down, so the output is rotated 180°. A disabled output reports no
 * transform over wlr-output-management, so `wlr-randr --on` would bring it back unrotated: set it
 * with every `--on`. Touch is flipped to match in labwc's `rc.xml`.
 */
const OUTPUT_TRANSFORM = '180';

/** labwc's usual socket, for when no socket can be found yet. */
const DEFAULT_WAYLAND_DISPLAY = 'wayland-1';

/** `wlr-randr` answers in well under a second, so by now it hangs. */
const SWITCH_TIMEOUT_MS = 5000;

/** Try again this long after a failed switch, e.g. while the compositor is still starting. */
const RETRY_MS = 2000;

export type ScreenState = 'on' | 'off';

const exec = promisify(execFile);
const log = consola.withTag('screen');

let wantedState: ScreenState | null = null;
let actualState: ScreenState | null = null;
let isSwitching = false;

// Detect at call time so a compositor that starts after vinyl is still found.
// Verify the env-provided value first: systemd may have a stale hardcoded name.
function resolveWaylandDisplay(): string {
  const { waylandDisplay, xdgRuntimeDir } = config;
  if (waylandDisplay && fs.existsSync(path.join(xdgRuntimeDir, waylandDisplay))) {
    return waylandDisplay;
  }

  try {
    const socket = fs.readdirSync(xdgRuntimeDir).find((entry) => /^wayland-\d+$/.test(entry));
    if (socket) return socket;
  } catch {
    // Runtime dir not readable: fall back to the default.
  }
  return DEFAULT_WAYLAND_DISPLAY;
}

/** Switches the panel on or off, retrying until it's in the last state asked for. */
export function setScreen(state: ScreenState): void {
  // Off the Pi there is no panel to switch.
  if (config.fakeScreen) return;

  wantedState = state;
  // A running switch picks up the new state when it's done.
  if (!isSwitching) void switchToWanted();
}

/** One switch at a time, so a quick off and on can't overtake each other. */
async function switchToWanted(): Promise<void> {
  isSwitching = true;
  let isFailing = false;

  while (wantedState && wantedState !== actualState) {
    const state = wantedState;
    try {
      await runWlrRandr(state);
      actualState = state;
      isFailing = false;
      log.success(state);
    } catch (error) {
      // Only log the first failure in a row: it retries every few seconds.
      if (!isFailing) log.error(error, `turning ${state} failed, retrying`);
      isFailing = true;

      // The panel may be in either state now, so don't skip the next switch.
      actualState = null;
      await sleep(RETRY_MS);
    }
  }

  isSwitching = false;
}

async function runWlrRandr(state: ScreenState): Promise<void> {
  const env = {
    ...process.env,
    WAYLAND_DISPLAY: resolveWaylandDisplay(),
    XDG_RUNTIME_DIR: config.xdgRuntimeDir,
  };
  const args = state === 'on' ? ['--on', '--transform', OUTPUT_TRANSFORM] : ['--off'];
  await exec('wlr-randr', ['--output', OUTPUT_NAME, ...args], { env, timeout: SWITCH_TIMEOUT_MS });
}
