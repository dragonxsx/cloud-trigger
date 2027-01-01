import type { JobId } from '@cloud-trigger/core';

const TURN_SPACING_MS = 20;

export class WaitingLine {
  readonly #lastTurns = new Map<JobId, number>();

  constructor(private readonly delayMs: number) {}

  get size(): number {
    return this.#lastTurns.size;
  }

  nextTurn(jobId: JobId, now: Date): Date {
    const lastTurn = this.#lastTurns.get(jobId);
    if (lastTurn === undefined) {
      this.#forgetPastTurns(now);
    }
    const turn = Math.max(
      now.getTime() + this.delayMs,
      lastTurn === undefined ? 0 : lastTurn + TURN_SPACING_MS,
    );
    this.#lastTurns.set(jobId, turn);

    return new Date(turn);
  }

  #forgetPastTurns(now: Date): void {
    for (const [jobId, turn] of this.#lastTurns) {
      if (turn < now.getTime()) {
        this.#lastTurns.delete(jobId);
      }
    }
  }
}
