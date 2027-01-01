import { newJobId } from '@cloud-trigger/core';
import { describe, expect, it } from 'vitest';

import { WaitingLine } from './waiting-line.js';

const at = (ms: number) => new Date(1_000_000 + ms);

describe('WaitingLine', () => {
  it('spaces the turns of one job, so polling does not grow with the backlog', () => {
    const line = new WaitingLine(1_000);
    const job = newJobId();
    expect([0, 0, 5].map((ms) => line.nextTurn(job, at(ms)))).toEqual([
      at(1_000),
      at(1_020),
      at(1_040),
    ]);
  });

  it('keeps jobs independent', () => {
    const line = new WaitingLine(1_000);
    line.nextTurn(newJobId(), at(0));
    expect(line.nextTurn(newJobId(), at(0))).toEqual(at(1_000));
  });

  it('returns to the plain delay once the line has passed, and forgets idle jobs', () => {
    const line = new WaitingLine(1_000);
    const job = newJobId();
    line.nextTurn(job, at(0));
    line.nextTurn(newJobId(), at(5_000));
    expect(line.size).toBe(1);
    expect(line.nextTurn(job, at(5_000))).toEqual(at(6_000));
  });
});
