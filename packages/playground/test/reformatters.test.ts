import { describe, expect, it } from 'vitest';
import { formattedPaste, onPaste } from '../src/reformatters.js';

describe('what’s pasted', () => {
  const file = { path: '/r/a.ts', text: 'x ;', range: { from: 0, to: 3 } };

  it('is formatted by the first plugin that does, passing over those that fail or can’t', async () => {
    expect(await formattedPaste(file)).toBeUndefined();
    const stops = [
      onPaste(() => Promise.reject(new Error('gone')), 'Fails'),
      onPaste(() => Promise.resolve({ refused: 'a syntax error' }), 'Refuses'),
      onPaste(() => Promise.resolve(undefined), 'Not its file'),
    ];
    expect(await formattedPaste(file)).toBeUndefined();
    stops.push(onPaste(({ text }) => Promise.resolve({ text: text.replace(' ', '') }), 'Tidy'));
    expect(await formattedPaste(file)).toEqual({ text: 'x;', name: 'Tidy' });
    for (const stop of stops) stop();
    expect(await formattedPaste(file)).toBeUndefined();
  });
});
