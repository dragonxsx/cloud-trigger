import { describe, expect, it } from 'vitest';

import { record, redo, startHistory, undo } from './graph-history';

const same = (a: number, b: number) => a === b;

describe('graph history', () => {
  it('undoes and redoes recorded states in order', () => {
    const history = record(record(startHistory(1), 2, same), 3, same);

    const back = undo(history);
    expect(back.present).toBe(2);
    expect(undo(back).present).toBe(1);
    expect(redo(back).present).toBe(3);
  });

  it('ignores a state equal to the present one', () => {
    const history = record(startHistory(1), 1, same);

    expect(history.past).toEqual([]);
  });

  it('drops the redo stack after a new change', () => {
    const history = record(undo(record(startHistory(1), 2, same)), 5, same);

    expect(history.future).toEqual([]);
    expect(redo(history).present).toBe(5);
  });

  it('keeps at most the limit of past states', () => {
    let history = startHistory(0);
    for (let i = 1; i <= 5; i++) {
      history = record(history, i, same, 3);
    }

    expect(history.past).toEqual([2, 3, 4]);
  });

  it('leaves the history alone when there is nothing to undo or redo', () => {
    const history = startHistory(1);

    expect(undo(history)).toBe(history);
    expect(redo(history)).toBe(history);
  });
});
