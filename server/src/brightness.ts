import { getPosition } from 'suncalc';
import type { Display } from '../../shared/display.ts';
import { setBacklight } from './backlight.ts';
import type { Poller } from './poller.ts';

/** Bavegem, Belgium: where the record player stands, for sunset and sunrise. */
const LATITUDE = 50.94;
const LONGITUDE = 3.87;

/** Backlight levels: while the sun is up, once it's dark, and while the clock shows. */
const DAY_PERCENT = 25;
const NIGHT_PERCENT = 10;
const CLOCK_PERCENT = 10;

/**
 * Re-send the brightness this often, so the twilight fade takes each 1% step as soon as it's due
 * (from 25% to 10% over 40 minutes, a step every 2 to 3 minutes). Resending also restores the
 * level if the panel resets it (a USB replug or power cycle).
 */
const BRIGHTNESS_INTERVAL_MS = 15_000;

/**
 * The fade runs while the sun sinks from the horizon (sunset) to 6° below it (end of civil
 * twilight, when it gets dark indoors), and back again at sunrise. In Belgium that takes 35 to
 * 50 minutes, depending on the season. https://en.wikipedia.org/wiki/Twilight#Civil_twilight
 */
const FADE_START_ALTITUDE_DEGREES = 0;
const FADE_END_ALTITUDE_DEGREES = -6;

/** Day brightness while the sun is up, night brightness once it's dark, a fade in between. */
export function brightnessAt(date: Date): number {
  const { altitude } = getPosition(date, LATITUDE, LONGITUDE);

  // How far the sun is through twilight: 0 at sunset, 1 once it's dark.
  const fadeProgress =
    (FADE_START_ALTITUDE_DEGREES - altitude) /
    (FADE_START_ALTITUDE_DEGREES - FADE_END_ALTITUDE_DEGREES);
  const darkness = Math.min(Math.max(fadeProgress, 0), 1);

  return Math.round(DAY_PERCENT + (NIGHT_PERCENT - DAY_PERCENT) * darkness);
}

/** The clock runs at its own level, to save power and backlight wear; the rest follows the sun. */
export function brightnessFor(display: Display, date: Date): number {
  if (display.kind === 'clock') return CLOCK_PERCENT;

  return brightnessAt(date);
}

/** Keeps the panel at the brightness for what it shows and the time of day. Returns a function that stops it. */
export function startBrightnessSchedule(poller: Poller): () => void {
  const apply = () => setBacklight(brightnessFor(poller.getState(), new Date()));

  apply();
  const timer = setInterval(apply, BRIGHTNESS_INTERVAL_MS);
  // Change level with the display, rather than up to an interval later.
  poller.on('change', apply);
  return () => {
    clearInterval(timer);
    poller.off('change', apply);
  };
}
