import { CHOREOGRAPHIES, type Choreography } from './choreographies.ts';
import { formatTime, timeAngles } from './digits.ts';
import type { ClockPosition } from './layout.ts';

// The rhythm of a minute, timed from the footage of A million Times (see choreographies.ts): the
// hands gather into a still pose, hold it, perform, and settle into the digits all at once.
const GATHER_MS = 1600;
const HOLD_MS = 700;
const LAND_MS = 2800;

/** How long a choreography plays before each minute change, including the hold. */
const PERFORM_MS = 16_000;
const MIN_PERFORM_MS = 4000;
/** The time stays readable at least this long, also when it lands shortly before a new minute. */
const MIN_REST_MS = 4000;

/**
 * Landing aims at the minute it finishes in. Look this much further ahead, so frame timing
 * can't make it land on the minute that is just ending.
 */
const LAND_LOOKAHEAD_MS = 500;
const MINUTE_MS = 60_000;
const SCHEDULE_INTERVAL_MS = 250;

/** How far ahead to look to measure how fast a hand is turning. */
const VELOCITY_PROBE_S = 0.05;

export interface Hand {
  readonly element: HTMLElement;
  angle: number;
  /** The move the hand makes while gathering or landing: from `start` to `target`. */
  start: number;
  target: number;
  /** Degrees per second the hand already turns at when the move starts. */
  startVelocity: number;
  /** Degrees per second the hand turned at in the last frame. */
  velocity: number;
}

export interface ClockHands {
  readonly position: ClockPosition;
  readonly hands: readonly [Hand, Hand];
}

/**
 * `time`: still on the digits. `gather`: moving into the choreography's opening pose. `perform`:
 * following the choreography. `land`: settling into the digits.
 */
type Phase = 'time' | 'gather' | 'perform' | 'land';

const mod = (n: number, m: number) => ((n % m) + m) % m;
const wrap180 = (degrees: number) => mod(degrees + 180, 360) - 180;

/**
 * The choreography that plays now. Kept outside the class, so each time the clock comes on it
 * continues with the next one. The kiosk page stays loaded while the screen is off.
 */
let choreographyIndex = -1;

/**
 * Drives the clock hands: they perform the choreography before each minute change, then land on
 * the new time and rest until the next one. Writes transforms straight to the DOM every frame,
 * outside React, and only animates while something moves.
 */
export class ClockMotion {
  private readonly clocks: readonly ClockHands[];
  private phase: Phase = 'time';
  private phaseStart = 0;
  private performMs = 0;
  private frameRequest = 0;
  private lastFrame = 0;
  private scheduleTimer: ReturnType<typeof setInterval> | undefined;

  constructor(clocks: readonly ClockHands[]) {
    this.clocks = clocks;
  }

  start(): void {
    // Wait for a frame, so a clock that React's StrictMode mounts and stops right away doesn't
    // use up a choreography.
    this.frameRequest = requestAnimationFrame(() => this.nextChoreography());
    this.scheduleTimer = setInterval(() => this.schedule(), SCHEDULE_INTERVAL_MS);
  }

  stop(): void {
    clearInterval(this.scheduleTimer);
    cancelAnimationFrame(this.frameRequest);
  }

  /**
   * Switches to the next choreography, from wherever the hands are. It plays briefly, so the
   * time shows again soon, and repeats before each minute change until the next switch.
   */
  nextChoreography(): void {
    choreographyIndex = (choreographyIndex + 1) % CHOREOGRAPHIES.length;
    this.startGathering(performance.now(), MIN_PERFORM_MS);
  }

  /** Starts the choreography in time to land on the next minute as it turns. */
  private schedule(): void {
    if (this.phase !== 'time' || performance.now() - this.phaseStart < MIN_REST_MS) return;

    const untilMinuteMs = MINUTE_MS - (Date.now() % MINUTE_MS);
    const performMs = untilMinuteMs - GATHER_MS - LAND_MS;
    if (performMs > PERFORM_MS) return;

    this.startGathering(performance.now(), Math.max(MIN_PERFORM_MS, performMs));
  }

  private get choreography(): Choreography {
    return CHOREOGRAPHIES[choreographyIndex];
  }

  /** Sends each hand the short way round to the choreography's opening pose. */
  private startGathering(now: number, performMs: number): void {
    this.phase = 'gather';
    this.phaseStart = now;
    this.performMs = performMs;

    for (const { position, hands } of this.clocks) {
      const pose = this.choreography(position, 0);
      hands.forEach((hand, i) => {
        hand.start = hand.angle;
        hand.startVelocity = hand.velocity;
        hand.target = hand.angle + wrap180(pose[i] - hand.angle);
      });
    }

    this.requestFrame();
  }

  /**
   * Aims each hand at its digit, ahead in the direction it is already turning. The distances
   * differ per hand, so the pattern falls apart before the digits appear.
   */
  private startLanding(now: number): void {
    const seconds = this.performedSeconds(now);
    this.phase = 'land';
    this.phaseStart = now;

    const time = formatTime(new Date(Date.now() + LAND_MS + LAND_LOOKAHEAD_MS));
    for (const { position, hands } of this.clocks) {
      const current = this.choreography(position, seconds);
      const soon = this.choreography(position, seconds + VELOCITY_PROBE_S);
      const targets = timeAngles(position, time);
      hands.forEach((hand, i) => {
        const velocity = (soon[i] - current[i]) / VELOCITY_PROBE_S;
        const direction = velocity < 0 ? -1 : 1;

        // Below a third of the distance it would cover at its current speed, `settle` overshoots
        // and turns back. Such a hand makes another full turn instead.
        const minTurn = (Math.abs(velocity) * LAND_MS) / 1000 / 3;
        const turn = minTurn + mod(direction * (targets[i] - current[i]) - minTurn, 360);

        hand.start = current[i];
        hand.startVelocity = velocity;
        hand.target = current[i] + direction * turn;
      });
    }
  }

  private frame(now: number): void {
    if (this.phase === 'gather' && now - this.phaseStart >= GATHER_MS) {
      this.phase = 'perform';
      this.phaseStart = now;
    }
    if (this.phase === 'perform' && now - this.phaseStart >= this.performMs) {
      this.startLanding(now);
    }

    // Follow the choreography, or carry on with the move into the pose or the digits.
    const elapsedMs = Math.max(0, now - this.phaseStart);
    const frameMs = now - this.lastFrame;
    this.lastFrame = now;
    const moveMs = this.phase === 'gather' ? GATHER_MS : LAND_MS;
    for (const { position, hands } of this.clocks) {
      const angles = this.choreography(position, this.performedSeconds(now));
      hands.forEach((hand, i) => {
        const previous = hand.angle;
        hand.angle = this.phase === 'perform' ? angles[i] : settle(hand, elapsedMs, moveMs);
        // A move and the choreography can be whole turns apart, so compare the short way round.
        if (frameMs > 0) hand.velocity = (wrap180(hand.angle - previous) / frameMs) * 1000;
        render(hand);
      });
    }

    // Every hand has landed: rest until the next choreography.
    if (this.phase === 'land' && elapsedMs >= LAND_MS) {
      this.phase = 'time';
      this.phaseStart = now;
      return;
    }

    this.requestFrame();
  }

  private requestFrame(): void {
    // A switch can come while a frame is pending: replace it, so only one loop runs.
    cancelAnimationFrame(this.frameRequest);
    this.frameRequest = requestAnimationFrame((time) => this.frame(time));
  }

  private performedSeconds(now: number): number {
    return Math.max(0, now - this.phaseStart - HOLD_MS) / 1000;
  }
}

/**
 * Where a hand is on its move from `start` to `target`: a cubic Hermite curve that starts at
 * the hand's own velocity and ends at a standstill, so there is no visible change of speed.
 */
function settle(hand: Hand, elapsedMs: number, durationMs: number): number {
  const p = Math.min(1, elapsedMs / durationMs);
  const distance = hand.target - hand.start;
  const startSlope = (hand.startVelocity * durationMs) / 1000;
  return hand.start + startSlope * p * (1 - p) ** 2 + distance * p ** 2 * (3 - 2 * p);
}

export function render(hand: Hand): void {
  hand.element.style.transform = `rotate(${hand.angle}deg)`;
}
