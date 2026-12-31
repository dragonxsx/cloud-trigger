import { describe, expect, it } from 'vitest';

import type { ProviderDto } from './api';
import {
  missingConfigIssues,
  missingNotificationFields,
  missingProviderConfig,
} from './missing-config';

const text = { type: 'string' };
const filled = { type: 'string', minLength: 1 };
const REQUIRED = 'Required';
const FULL_URL = 'Enter a full URL, e.g. https://example.com';

const object = (
  properties: Record<string, unknown>,
  required: readonly string[] = Object.keys(properties),
) => ({ type: 'object', properties, required });

const constant = (value: string) => ({ type: 'string', const: value });

describe('missingConfigIssues', () => {
  it('reports every missing required key and ignores defaulted ones', () => {
    const schema = object({ host: filled, from: filled, port: { default: 25 } }, ['host', 'from']);

    expect(missingConfigIssues(schema, { from: '' })).toEqual([
      { path: 'host', message: REQUIRED },
      { path: 'from', message: REQUIRED },
    ]);
    expect(missingConfigIssues(schema, undefined)).toHaveLength(2);
  });

  it('accepts an empty string the schema allows', () => {
    expect(missingConfigIssues(object({ template: text }), { template: '' })).toEqual([]);
  });

  it.each(['http://', 'https://', ' HTTPS:// '])('treats %j as missing', (url) => {
    expect(missingConfigIssues(object({ url: text }), { url })).toEqual([
      { path: 'url', message: FULL_URL },
    ]);
  });

  it('leaves a bare scheme alone in an optional field and any real or secret URL', () => {
    const schema = object({ url: text, note: text }, ['url']);

    expect(missingConfigIssues(schema, { url: 'https://{{secret:H}}', note: 'https://' })).toEqual(
      [],
    );
  });

  it('follows the selected union branch', () => {
    const schema = object({
      auth: {
        oneOf: [
          object({ type: constant('none') }),
          object({ type: constant('bearer'), token: filled }),
          object({ type: constant('basic'), username: filled, password: text }),
        ],
      },
    });

    expect(missingConfigIssues(schema, { auth: { type: 'none' } })).toEqual([]);
    expect(missingConfigIssues(schema, { auth: { type: 'bearer' } })).toEqual([
      { path: 'auth.token', message: REQUIRED },
    ]);
    expect(missingConfigIssues(schema, { auth: { type: 'basic', password: '' } })).toEqual([
      { path: 'auth.username', message: REQUIRED },
    ]);
  });

  it.each([[undefined], [[]], [[undefined]], [['']]])('counts %j as an empty list', (brokers) => {
    const schema = object({ brokers: { type: 'array', minItems: 1, items: text } });

    expect(missingConfigIssues(schema, { brokers })).toEqual([
      { path: 'brokers', message: 'Add at least one' },
    ]);
  });

  it('checks an optional object only when it is present', () => {
    const schema = object({ signing: object({ secret: filled }) }, []);

    expect(missingConfigIssues(schema, {})).toEqual([]);
    expect(missingConfigIssues(schema, { signing: {} })).toEqual([
      { path: 'signing.secret', message: REQUIRED },
    ]);
  });

  it('checks list items, except settings a connection supplies', () => {
    const item = object({ type: { const: 'http' }, config: object({ url: text }) });
    const schema = object({ targets: { type: 'array', minItems: 1, items: { anyOf: [item] } } });

    expect(
      missingConfigIssues(schema, {
        targets: [
          { type: 'http', config: {} },
          { type: 'http', config: {}, connection: { key: 'billing' } },
        ],
      }),
    ).toEqual([{ path: 'targets.0.config.url', message: REQUIRED }]);
  });
});

const provider = (
  values: Pick<ProviderDto, 'kind' | 'type' | 'configSchema'> & Partial<ProviderDto>,
): ProviderDto => ({
  displayName: values.type,
  description: '',
  extractsConnection: false,
  ...values,
});

const providers: ProviderDto[] = [
  provider({
    kind: 'target',
    type: 'kafka',
    configSchema: object({ topic: text, brokers: { type: 'array', minItems: 1 } }, ['topic']),
    connectionType: 'kafka',
    connectionFields: ['brokers'],
  }),
  provider({
    kind: 'connection',
    type: 'kafka',
    configSchema: object({ brokers: { type: 'array', minItems: 1 } }),
  }),
  provider({ kind: 'notifier', type: 'webhook', configSchema: object({ url: text }) }),
];

const missing = (connection?: { key: string; endpoint?: string }) =>
  Object.keys(
    missingProviderConfig(
      providers,
      'target',
      { type: 'kafka', config: { brokers: [] }, connection },
      'target.config',
    ),
  );

describe('missingProviderConfig', () => {
  it('needs the connection settings when no connection is picked', () => {
    expect(missing()).toEqual(['target.config.topic', 'target.config.brokers']);
  });

  it('needs only the request settings with a connection, and nothing with an endpoint', () => {
    expect(missing({ key: 'events' })).toEqual(['target.config.topic']);
    expect(missing({ key: 'events', endpoint: 'orders' })).toEqual([]);
  });

  it('leaves unknown providers to the server', () => {
    expect(missingProviderConfig([], 'target', { type: 'kafka' }, 'target.config')).toEqual({});
  });
});

describe('missingNotificationFields', () => {
  it('reports the events and the settings of each rule', () => {
    expect(
      missingNotificationFields(
        providers,
        [
          { on: ['late'], notifier: { type: 'webhook', config: { url: 'https://x.test' } } },
          { on: [], notifier: { type: 'webhook', config: {} } },
        ],
        'notifications',
      ),
    ).toEqual({
      'notifications.1.on': 'Pick at least one event',
      'notifications.1.notifier.config.url': REQUIRED,
    });
  });
});
