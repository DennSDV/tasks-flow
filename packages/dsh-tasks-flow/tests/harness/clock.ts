/**
 * The clock and the timers of a scenario.
 *
 * A scenario must not wait for wall-clock time: the board reads the clock in
 * several places (the run's start, the schedule's targets, the settle
 * instants), and it arms timers of its own (the roster poll, the schedule
 * timer, the retry after a failed poll). Both are therefore handed to the
 * scenario as controls: the clock is moved by hand, and the timers are fired
 * by hand, exactly the way the board's own timer fires them.
 */
import type { HostTimerFace } from '../../src/host-service.ts'

/**
 * The clock of a scenario.
 *
 * The board reads the wall clock in several places (the run's start, the
 * schedule's targets, the settle instants), so a scenario that wants a
 * schedule to fire must be able to MOVE the clock rather than wait for it.
 */
export class TestClock {
  private current: number

  constructor(start = 1_700_000_000_000) {
    this.current = start
  }

  /** The instant the board sees. */
  now = (): number => this.current

  /**
   * Move the clock forward.
   * @param ms - how many milliseconds pass.
   */
  advance(ms: number): void {
    this.current += ms
  }

  /**
   * Put the clock at an exact instant.
   * @param at - the instant the board sees from now on.
   */
  set(at: number): void {
    this.current = at
  }
}

/** One armed timer of the controllable timer face. */
export interface ArmedTimer {
  /** What the timer does when it fires. */
  callback: () => void
  /** How long the timer waited, in ms. */
  delay: number
}

/**
 * The board's timers, under the scenario's control.
 *
 * The board arms one repeating roster poll and one timer per due schedule.
 * A scenario fires them explicitly, so no test waits on wall-clock time.
 */
export class ControllableTimers implements HostTimerFace {
  /** Every repeating timer the board armed, oldest first. */
  readonly intervals: ArmedTimer[] = []
  /** Every one-shot timer the board armed, oldest first. */
  readonly timeouts: ArmedTimer[] = []

  timeout(callback: () => void, delay: number): () => void {
    const armed: ArmedTimer = { callback, delay }
    this.timeouts.push(armed)
    return () => {
      const index = this.timeouts.indexOf(armed)
      if (index >= 0) this.timeouts.splice(index, 1)
    }
  }

  interval(callback: () => void, delay: number): () => void {
    const armed: ArmedTimer = { callback, delay }
    this.intervals.push(armed)
    return () => {
      const index = this.intervals.indexOf(armed)
      if (index >= 0) this.intervals.splice(index, 1)
    }
  }

  /** The repeating timer the board armed last. */
  get lastInterval(): ArmedTimer | undefined {
    return this.intervals.at(-1)
  }

  /** The one-shot timer the board armed last. */
  get lastTimeout(): ArmedTimer | undefined {
    return this.timeouts.at(-1)
  }

  /** Fire the repeating timer once, the way a poll tick arrives. */
  fireInterval(): void {
    this.lastInterval?.callback()
  }

  /**
   * Fire the one-shot timer the board armed last, the way a due schedule fires.
   * @returns whether a timer was armed to fire.
   */
  fireTimeout(): boolean {
    const armed = this.timeouts.at(-1)
    if (armed === undefined) return false
    this.timeouts.splice(this.timeouts.length - 1, 1)
    armed.callback()
    return true
  }
}
