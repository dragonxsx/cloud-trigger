import { describe, expect, it } from 'vitest';

import { describeTest } from './summary';

const ADDRESS = 'https://api.example.com/v1';

describe('describeTest', () => {
  it('passes when the configured address answers with a success status', () => {
    expect(describeTest({ ok: true, message: `${ADDRESS} answered HTTP 200` }, ADDRESS)).toEqual({
      tone: 'ok',
      message: `${ADDRESS} answered HTTP 200`,
    });
  });

  it('warns when the address path answers with an error status', () => {
    expect(describeTest({ ok: true, message: `${ADDRESS} answered HTTP 404` }, ADDRESS)).toEqual({
      tone: 'warn',
      message: `Reachable, but ${ADDRESS} answered HTTP 404`,
    });
  });

  it('keeps a rejection message that contains the address', () => {
    const message = `${ADDRESS} rejected the credentials with HTTP 401`;
    expect(describeTest({ ok: false, message }, ADDRESS)).toEqual({ tone: 'fail', message });
  });

  it('explains network errors', () => {
    const result = { ok: false, message: 'ECONNREFUSED: connect ECONNREFUSED' };
    expect(describeTest(result, ADDRESS).message).toBe(
      'Could not connect to api.example.com (connection refused)',
    );
  });
});
