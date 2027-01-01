import { z } from 'zod';

export const UrlBoolean = z.union([
  z.boolean(),
  z.enum(['true', 'false']).transform((value) => value === 'true'),
]);

export const UrlDate = z.iso.datetime({ offset: true });
