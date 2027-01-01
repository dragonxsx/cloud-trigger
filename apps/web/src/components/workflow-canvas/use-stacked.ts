import { useMediaQuery } from '@mantine/hooks';

const SIDE_BY_SIDE = '(min-width: 1600px)';

export const SIDE_BY_SIDE_MEDIA = `@media ${SIDE_BY_SIDE}`;

export const useStacked = (): boolean =>
  !useMediaQuery(SIDE_BY_SIDE, undefined, { getInitialValueInEffect: false });
