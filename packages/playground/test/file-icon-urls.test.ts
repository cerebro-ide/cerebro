import { expect, it } from 'vitest';
import { URLS } from '../src/file-icon-urls.js';

it('has the icons’ addresses, in a file without JSX, as every use of Vite’s glob is', () => {
  expect(URLS['./file-icons/typeScript.svg']).toBeDefined();
  const sources = import.meta.glob<string>('../src/**/*.tsx', {
    eager: true,
    query: '?raw',
    import: 'default',
  });
  expect(Object.keys(sources)).toContain('../src/file-icons.tsx');
  expect(
    Object.keys(sources).filter((path) => sources[path]?.includes('import.meta.glob')),
  ).toEqual([]);
});
