import { describe, expect, it } from 'vitest';

import { errorCodeText, errorText, failureLabel } from './run-result';

describe('error texts', () => {
  it('explains known codes and keeps unknown ones', () => {
    expect(errorCodeText('ECONNREFUSED')).toBe('Connection refused by host');
    expect(errorCodeText('E_CUSTOM')).toBe('E_CUSTOM');
  });

  it('prefers the message, and falls back to the code when it is blank', () => {
    expect(errorText({ code: 'timeout', message: 'Took too long' })).toBe('Took too long');
    expect(errorText({ code: 'timeout', message: ' ' })).toBe('Run exceeded its timeout');
    expect(errorText(undefined)).toBe('');
  });

  it('labels a failure group by its code and status', () => {
    expect(failureLabel({ errorCode: 'http_assertion', statusCode: 500 })).toBe(
      'Response check failed · HTTP 500',
    );
    expect(failureLabel({ errorCode: 'ENOTFOUND', statusCode: null })).toBe('Host not found');
    expect(failureLabel({ errorCode: null, statusCode: null })).toBe('No error recorded');
  });
});
