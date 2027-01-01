import type { ParseResponse, RouterProvider } from '@refinedev/core';
import refineRouterProvider from '@refinedev/react-router';
import { useCallback } from 'react';
import { useLocation } from 'react-router';

interface Address {
  readonly pathname: string;
  readonly search: string;
}

export const parseOrKeepReturnPath = (
  parse: () => ParseResponse,
  { pathname, search }: Address,
): ParseResponse => {
  try {
    return parse();
  } catch (error: unknown) {
    if (!(error instanceof URIError)) {
      throw error;
    }

    return { pathname, params: { to: new URLSearchParams(search).get('to') ?? undefined } };
  }
};

const useNoParse = () => (): ParseResponse => ({});
const useRefineParse = refineRouterProvider.parse ?? useNoParse;

function useSafeParse(): () => ParseResponse {
  const parse = useRefineParse();
  const { pathname, search } = useLocation();

  return useCallback(
    () => parseOrKeepReturnPath(parse, { pathname, search }),
    [parse, pathname, search],
  );
}

export const routerProvider: RouterProvider = { ...refineRouterProvider, parse: useSafeParse };
