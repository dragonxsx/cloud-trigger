interface Identified {
  readonly id: string;
}

export interface HeldRows<T> {
  readonly shown: readonly T[];
  readonly incoming: number;
}

const stillPresent = <T extends Identified>(
  held: readonly T[] | null,
  rows: readonly T[],
): readonly T[] => {
  const latest = new Map(rows.map((row) => [row.id, row]));

  return (held ?? []).flatMap((row) => latest.get(row.id) ?? []);
};

export const holdRows = <T extends Identified>(
  held: readonly T[] | null,
  rows: readonly T[],
): readonly T[] | null => {
  if (stillPresent(held, rows).length > 0) {
    return held;
  }

  return rows.length > 0 ? rows : null;
};

export const heldRows = <T extends Identified>(
  held: readonly T[] | null,
  rows: readonly T[],
): HeldRows<T> => {
  const shown = stillPresent(held, rows);
  if (held === null || shown.length === 0) {
    return { shown: rows, incoming: 0 };
  }
  const known = new Set(held.map((row) => row.id));

  return { shown, incoming: rows.filter((row) => !known.has(row.id)).length };
};
