import { describe, expect, it } from 'vitest';

import { losesUnsavedChanges } from './unsaved-changes';

const departure = { unsaved: true, from: '/jobs/create', to: '/jobs', action: 'PUSH' } as const;

describe('losesUnsavedChanges', () => {
  it('asks before a link, Back or Forward leaves unsaved edits', () => {
    expect(losesUnsavedChanges(departure)).toBe(true);
    expect(losesUnsavedChanges({ ...departure, action: 'POP' })).toBe(true);
  });

  it('lets a clean page, a redirect and a same-page change through', () => {
    expect(losesUnsavedChanges({ ...departure, unsaved: false })).toBe(false);
    expect(losesUnsavedChanges({ ...departure, action: 'REPLACE' })).toBe(false);
    expect(losesUnsavedChanges({ ...departure, to: '/jobs/create' })).toBe(false);
  });

  it('never holds up sign-in', () => {
    expect(losesUnsavedChanges({ ...departure, to: '/login' })).toBe(false);
  });
});
