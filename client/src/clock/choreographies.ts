import type { HandAngles } from './digits.ts';
import type { ClockPosition } from './layout.ts';

/**
 * A choreography gives every hand's angles as a function of the clock's position and the seconds
 * since the choreography started. At 0 seconds it is a still pose, which the hands gather into
 * first. It must be continuous in time, because the hands follow it frame by frame.
 *
 * They are rebuilt from the studio's own footage of ClockClock and its larger siblings, on
 * https://www.humanssince1982.com. Speeds, angles and delays are estimates, read frame by frame
 * in December 2026.
 */
export type Choreography = (clock: ClockPosition, seconds: number) => HandAngles;

/** How long a hand takes to reach its turning speed. */
const SPIN_UP_S = 1;

/** How much later a ripple reaches a clock one dial radius further from its source. */
const RIPPLE_S_PER_RADIUS = 1.2;

/** Seconds' worth of turning at full speed, for a hand that sets off smoothly after a delay. */
function turningSeconds(seconds: number, delay = 0): number {
  const elapsed = Math.max(0, seconds - delay);
  return elapsed < SPIN_UP_S ? elapsed ** 2 / (2 * SPIN_UP_S) : elapsed - SPIN_UP_S / 2;
}

/** Both hands spread evenly around a direction. */
const chevron = (direction: number, spread: number): HandAngles => [
  direction + spread / 2,
  direction - spread / 2,
];

/** Both hands opposite each other: one straight bar through the centre. */
const bar = (direction: number): HandAngles => [direction, direction + 180];

/** Distance from the middle of the dial's top edge, in dial radii. */
const distanceFromTop = (clock: ClockPosition) => Math.hypot(clock.x - 50, clock.y) / 50;

/** In the order they take turns. */
export const CHOREOGRAPHIES: readonly Choreography[] = [
  // Concentric rings that fold into arrows pointing out, then in, then close
  // into rings again, rippling out from the centre. The two hands turn in opposite directions.
  (clock, seconds) =>
    chevron(
      clock.bearing,
      180 - 2 * 80 * turningSeconds(seconds, RIPPLE_S_PER_RADIUS * clock.reach),
    ),
  // A fan of bars that rolls slowly sideways across the dial.
  (clock, seconds) => bar(14 * clock.column + 28 * turningSeconds(seconds)),
  // Vertical bars, set turning by a ripple from the top edge.
  (clock, seconds) =>
    bar(65 * turningSeconds(seconds, RIPPLE_S_PER_RADIUS * distanceFromTop(clock))),
  // A fan of bars that rolls diagonally down the dial.
  (clock, seconds) => bar(35 * turningSeconds(seconds) - 20 * clock.row - 7 * clock.column),
];
