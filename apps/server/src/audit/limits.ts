export type BudgetVerdict = 'allowed' | 'first_refused' | 'refused';

export class AuditBudget {
  #windowStart = Number.NEGATIVE_INFINITY;
  #used = 0;

  constructor(
    readonly limit: number,
    private readonly windowMs: number,
  ) {}

  take(now: Date): BudgetVerdict {
    if (now.getTime() - this.#windowStart >= this.windowMs) {
      this.#windowStart = now.getTime();
      this.#used = 0;
    }
    this.#used++;
    if (this.#used <= this.limit) {
      return 'allowed';
    }

    return this.#used === this.limit + 1 ? 'first_refused' : 'refused';
  }
}

export class OncePerWindow {
  readonly #seen = new Map<string, number>();

  constructor(private readonly windowMs: number) {}

  isFirst(key: string, now: Date): boolean {
    for (const [seen, at] of this.#seen) {
      if (now.getTime() - at >= this.windowMs) {
        this.#seen.delete(seen);
      }
    }
    if (this.#seen.has(key)) {
      return false;
    }
    this.#seen.set(key, now.getTime());

    return true;
  }
}
