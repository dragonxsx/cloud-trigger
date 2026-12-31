import type { RunDto } from './api';

export const lastResult = (run: RunDto) =>
  run.status === 'succeeded' ||
  run.status === 'failed' ||
  run.status === 'timed_out' ||
  run.status === 'cancelled'
    ? run.result
    : run.attempts.at(-1)?.result;

const ERROR_TEXT: Readonly<Record<string, string>> = {
  ECONNREFUSED: 'Connection refused by host',
  ENOTFOUND: 'Host not found',
  EAI_AGAIN: 'DNS lookup failed',
  ETIMEDOUT: 'Connection timed out',
  ECONNRESET: 'Connection reset by host',
  EHOSTUNREACH: 'Host unreachable',
  ENETUNREACH: 'Network unreachable',
  EPIPE: 'Connection closed by host',
  CERT_HAS_EXPIRED: 'TLS certificate has expired',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'Self-signed TLS certificate',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'TLS certificate could not be verified',
  http_assertion: 'Response check failed',
  network_error: 'Network error',
  timeout: 'Run exceeded its timeout',
  cancelled: 'Cancelled',
  lease_lost: 'Worker stopped responding',
  input_failed: 'Input from the upstream run failed',
  invalid_config: 'Invalid job configuration',
  unexpected: 'Unexpected error',
};

export const errorCodeText = (code: string): string => ERROR_TEXT[code] ?? code;

export const errorText = (
  error: { readonly code: string; readonly message: string } | undefined,
): string => {
  if (error === undefined) {
    return '';
  }

  return error.message.trim() === '' ? errorCodeText(error.code) : error.message;
};

export const failureLabel = (failure: {
  readonly errorCode: string | null;
  readonly statusCode: number | null;
}): string => {
  const { errorCode, statusCode } = failure;
  const text = errorCode === null ? 'No error recorded' : errorCodeText(errorCode);

  return statusCode === null ? text : `${text} · HTTP ${String(statusCode)}`;
};
