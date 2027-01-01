import { describe, expect, it } from 'vitest';

import { formattedRecord, responseBody } from './response-body';

const missing = (emptyText: string) => ({ text: undefined, label: 'Response body', emptyText });

describe('responseBody', () => {
  it('formats JSON and leaves other text alone', () => {
    expect(responseBody({ body: '{"a":1}', truncated: false })).toMatchObject({
      text: '{\n  "a": 1\n}',
      label: 'Response body',
    });
    expect(responseBody({ body: 'plain', truncated: true })).toMatchObject({
      text: 'plain',
      label: 'Response body (truncated)',
    });
  });

  it('says why a body is missing, without calling it truncated', () => {
    expect(responseBody({ body: '', truncated: false })).toEqual(
      missing('The response had no body.'),
    );
    expect(responseBody({ truncated: false })).toEqual(missing('The response had no body.'));
    expect(responseBody({ truncated: true })).toEqual(
      missing('Body not kept. Only the latest attempt keeps its response body.'),
    );
    expect(responseBody({ body: '', truncated: true })).toEqual(
      missing('Body not kept because of the response size limit.'),
    );
  });
});

describe('formattedRecord', () => {
  it('has nothing to show for an empty or missing record', () => {
    expect(formattedRecord({})).toBeUndefined();
    expect(formattedRecord(undefined)).toBeUndefined();
    expect(formattedRecord({ a: 'b' })).toBe('{\n  "a": "b"\n}');
  });
});
