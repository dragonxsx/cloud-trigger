const PATH_IN_APP = /^\/(?![/\\])[^\t\r\n]*$/;

export const returnPath = (target: unknown): string | undefined =>
  typeof target === 'string' && PATH_IN_APP.test(target) ? target : undefined;
