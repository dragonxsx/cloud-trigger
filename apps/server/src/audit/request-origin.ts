import { AsyncLocalStorage } from 'node:async_hooks';
import { isIP } from 'node:net';

import type { AuditOrigin } from '@cloud-trigger/core';
import type { NextFunction, Request, Response } from 'express';

export type RequestOrigin = Omit<AuditOrigin, 'source'>;

const UNKNOWN_ORIGIN: RequestOrigin = { requestId: null, ip: null, userAgent: null };

const current = new AsyncLocalStorage<RequestOrigin>();

export const requestOrigin = (): RequestOrigin => current.getStore() ?? UNKNOWN_ORIGIN;

const addressOf = (req: Request): string | null =>
  [req.ip, req.socket.remoteAddress].find((ip) => ip !== undefined && isIP(ip) !== 0) ?? null;

export const captureRequestOrigin = (req: Request, _res: Response, next: NextFunction): void => {
  const requestId: unknown = req.id;
  current.run(
    {
      requestId: typeof requestId === 'string' ? requestId : null,
      ip: addressOf(req),
      userAgent: req.get('user-agent') ?? null,
    },
    next,
  );
};
