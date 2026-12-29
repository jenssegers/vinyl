import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setScreen } from './screen.ts';

vi.mock('./config.ts', () => ({
  config: { fakeScreen: false, xdgRuntimeDir: '/nonexistent' },
}));

const ON = '--output HDMI-A-1 --on --transform 180';
const OFF = '--output HDMI-A-1 --off';

/** Longer than the retry delay. */
const WAIT = { timeout: 4000 };

let directory: string;
let originalPath: string | undefined;

const calls = (): string[] =>
  fs.readFileSync(path.join(directory, 'calls'), 'utf8').split('\n').filter(Boolean);

// A stand-in `wlr-randr` that takes a moment, records its arguments, and fails once when asked to.
beforeEach(() => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'vinyl-screen-'));
  fs.writeFileSync(path.join(directory, 'calls'), '');
  fs.writeFileSync(
    path.join(directory, 'wlr-randr'),
    `#!/bin/sh
sleep 0.1
echo "$*" >> "${directory}/calls"
if [ -e "${directory}/fail" ]; then rm "${directory}/fail"; exit 1; fi
`,
    { mode: 0o755 },
  );
  originalPath = process.env.PATH;
  process.env.PATH = `${directory}:${originalPath}`;
});

afterEach(() => {
  process.env.PATH = originalPath;
  fs.rmSync(directory, { recursive: true });
});

it('ends in the last state asked for, also when it changes mid-switch or a switch fails', async () => {
  setScreen('on');
  await vi.waitFor(() => expect(calls()).toEqual([ON]), WAIT);

  // A touch while the screen is going off.
  setScreen('off');
  setScreen('off');
  await vi.waitFor(() => expect(calls()).toEqual([ON, OFF]), WAIT);
  setScreen('off');
  setScreen('on');
  await vi.waitFor(() => expect(calls()).toEqual([ON, OFF, ON]), WAIT);

  fs.writeFileSync(path.join(directory, 'fail'), '');
  setScreen('off');
  await vi.waitFor(() => expect(calls()).toEqual([ON, OFF, ON, OFF, OFF]), WAIT);
});
