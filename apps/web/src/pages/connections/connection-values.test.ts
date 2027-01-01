import { describe, expect, it } from 'vitest';

import type { ProviderDto } from '../../lib/api';
import { blankConnection, connectionValidator } from './connection-values';

const http = (kind: 'connection' | 'target', key: string): ProviderDto => ({
  kind,
  type: 'http',
  displayName: 'HTTP',
  description: '',
  extractsConnection: false,
  configSchema: { type: 'object', properties: { [key]: { type: 'string' } }, required: [key] },
});

const reported = (errors: Record<string, unknown>) =>
  Object.keys(errors).filter((path) => errors[path] !== undefined);

describe('connectionValidator', () => {
  const validate = connectionValidator([http('connection', 'baseUrl'), http('target', 'url')]);

  it('reports the key and the address of an untouched form together', () => {
    expect(reported(validate(blankConnection))).toEqual(['key', 'config.baseUrl']);
  });

  it('reports endpoints and overlays, but requires nothing in an overlay patch', () => {
    const errors = validate({
      ...blankConnection,
      key: 'billing',
      config: { baseUrl: 'https://api.example.com' },
      endpoints: [
        { key: 'charge', name: '', description: '', target: { type: 'http', config: {} } },
        {
          key: 'charge',
          name: '',
          description: '',
          target: { type: 'http', config: { url: '/' } },
        },
      ],
      overlays: [
        { environment: '', endpoints: [] },
        { environment: 'prod', config: {}, endpoints: [{ key: 'charge', config: {} }] },
      ],
    });

    expect(reported(errors)).toEqual([
      'endpoints.0.target.config.url',
      'endpoints.1.key',
      'overlays.0.environment',
    ]);
  });
});
