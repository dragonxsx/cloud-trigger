export interface BodyView {
  readonly text: string | undefined;
  readonly label: string;
  readonly emptyText: string;
}

const pretty = (body: string): string => {
  try {
    const parsed: unknown = JSON.parse(body);

    return JSON.stringify(parsed, null, 2);
  } catch {
    return body;
  }
};

export const formattedBody = (body: string | undefined): string | undefined =>
  body === undefined || body === '' ? undefined : pretty(body);

export const formattedRecord = (
  record: Readonly<Record<string, unknown>> | undefined,
): string | undefined =>
  record === undefined || Object.keys(record).length === 0
    ? undefined
    : JSON.stringify(record, null, 2);

const missingBody = (body: string | undefined, truncated: boolean): string => {
  if (!truncated) {
    return 'The response had no body.';
  }

  return body === undefined
    ? 'Body not kept. Only the latest attempt keeps its response body.'
    : 'Body not kept because of the response size limit.';
};

export const responseBody = (response: {
  readonly body?: string | undefined;
  readonly truncated: boolean;
}): BodyView => {
  const text = formattedBody(response.body);

  return {
    text,
    label: text !== undefined && response.truncated ? 'Response body (truncated)' : 'Response body',
    emptyText: missingBody(response.body, response.truncated),
  };
};
