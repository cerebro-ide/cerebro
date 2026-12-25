import { expect, it } from 'vitest';

it('has every colour and size that the stylesheets and the code ask of it', () => {
  const themes = import.meta.glob<string>('../../theme/*.css', {
    eager: true,
    query: '?raw',
    import: 'default',
  });
  const sources = {
    ...import.meta.glob<string>('../../*/src/**/*.css', {
      eager: true,
      query: '?raw',
      import: 'default',
    }),
    ...import.meta.glob<string>('../../*/src/**/*.{ts,tsx}', {
      eager: true,
      query: '?raw',
      import: 'default',
    }),
  };
  const texts = (files: Record<string, string>) => Object.values(files).join('\n');
  // Set in the theme, or by the code itself on an element (a style's key, or setProperty).
  const set = new Set(
    [
      ...texts({ ...themes, ...sources }).matchAll(
        /(--cerebro-[\w-]+)['"]?\s*:|setProperty\(\s*'(--cerebro-[\w-]+)/g,
      ),
    ].map(([, key, property]) => key ?? property),
  );
  expect(set).toContain('--cerebro-panel');
  // One without another to fall back on; a name that the code completes ends in a dash.
  const asked = Object.entries(sources).flatMap(([file, text]) =>
    [...text.matchAll(/var\((--cerebro-[\w-]*\w)\)/g)].map(([, name]) => ({ file, name })),
  );
  expect(asked.length).toBeGreaterThan(100);
  expect(asked.filter(({ name }) => !set.has(name))).toEqual([]);
});
