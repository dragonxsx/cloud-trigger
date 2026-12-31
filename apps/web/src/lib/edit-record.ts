import type { HttpError } from '@refinedev/core';

const VERSION_CONFLICT = /was modified concurrently$/;

export const loadOnceOptions = (loaded: boolean) => ({
  enabled: !loaded,
  staleTime: 0,
  structuralSharing: !loaded,
});

export const isVersionConflict = ({
  statusCode,
  message,
}: Pick<HttpError, 'statusCode' | 'message'>): boolean =>
  statusCode === 409 && VERSION_CONFLICT.test(message);
