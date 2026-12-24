import { beforeEach, describe, expect, it, vi } from 'vitest';

const setSpellCheckerLanguages = vi.hoisted(() => vi.fn());
vi.mock('electron', () => ({ session: { defaultSession: { setSpellCheckerLanguages } } }));

const { installSpelling } = await import('../src/spelling.js');

describe('the spell checker’s languages', () => {
  beforeEach(() => {
    setSpellCheckerLanguages.mockClear();
  });

  it('are both Englishes', () => {
    installSpelling('linux');
    expect(setSpellCheckerLanguages.mock.calls).toEqual([[['en-US', 'en-GB']]]);
  });

  it('are the system’s on macOS', () => {
    installSpelling('darwin');
    expect(setSpellCheckerLanguages).not.toHaveBeenCalled();
  });
});
