const inSentence = (label: string): string =>
  /^[A-Z][a-z]/.test(label) ? `${label.charAt(0).toLowerCase()}${label.slice(1)}` : label;

export const revealLabel = (noun: string, visible: boolean): string =>
  `${visible ? 'Hide' : 'Show'} ${inSentence(noun)}`;
