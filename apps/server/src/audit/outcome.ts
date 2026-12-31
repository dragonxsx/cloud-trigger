import type { AuditOutcome } from '@cloud-trigger/core';
import { ORPCError } from '@orpc/server';
import { z } from 'zod';

type Rejection = Exclude<AuditOutcome, { status: 'succeeded' }>;

const DENIED_CODES: ReadonlySet<string> = new Set([
  'UNAUTHORIZED',
  'FORBIDDEN',
  'TOO_MANY_REQUESTS',
]);

const PathSegment = z.union([
  z.union([z.string(), z.number()]).transform(String),
  z.object({ key: z.union([z.string(), z.number()]) }).transform(({ key }) => String(key)),
]);
const IssuePaths = z
  .object({
    issues: z.array(
      z.object({
        path: z
          .union([z.string(), z.array(PathSegment).transform((path) => path.join('.'))])
          .catch(''),
      }),
    ),
  })
  .transform(({ issues }) => issues.map((issue) => issue.path).filter((path) => path !== ''))
  .catch([]);

const ApiError = z.object({ code: z.string(), message: z.string(), data: z.unknown() });

export const auditOutcomeOf = (error: unknown): Rejection => {
  const parsed = error instanceof ORPCError ? ApiError.safeParse(error) : undefined;
  if (parsed?.success !== true) {
    return {
      status: 'failed',
      code: 'INTERNAL_SERVER_ERROR',
      message: 'Unexpected error; part of the change may have been applied',
      paths: [],
    };
  }

  const { code, message, data } = parsed.data;

  return {
    status: DENIED_CODES.has(code) ? 'denied' : 'failed',
    code,
    message,
    paths: IssuePaths.parse(data),
  };
};
