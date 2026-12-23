import { render } from '@cerebro-ide/jsx';
import { afterEach, expect, it } from 'vitest';
import { EXTENSIONS, fileIcon, fileType, folderIcon, NAMES, PATTERNS } from '../src/file-icons.js';
import '../src/playground.css';

const theme = document.documentElement.getAttribute('data-cerebro-theme');
let dispose: (() => void) | undefined;
afterEach(() => {
  dispose?.();
  dispose = undefined;
  if (theme === null) document.documentElement.removeAttribute('data-cerebro-theme');
  else document.documentElement.setAttribute('data-cerebro-theme', theme);
});

it('tells a file’s type by its name, then how it looks, then its extension', () => {
  const types = (...paths: string[]) => paths.map(fileType);
  expect(types('/r/package.json', '/r/tsconfig.json', 'a.schema.json', '.gitignore')).toEqual([
    'npm',
    'json',
    'jsonSchema',
    'gitignore',
  ]);
  expect(types('a.ts', 'a.d.ts', 'a.test.ts', 'a.spec.mts', 'a.tsx', 'a.test.tsx')).toEqual([
    'typeScript',
    'typeScript',
    'tsTest',
    'tsTest',
    'tsx',
    'tsxTest',
  ]);
  expect(types('eslint.config.js', '.prettierrc', '.dockerignore', '.env.local')).toEqual([
    'eslint',
    'prettier',
    'ignored',
    'config',
  ]);
  // Whatever the case; an image the viewer opens, and one it doesn’t.
  expect(types('README.MD', 'photo.JPG', 'logo.svg')).toEqual(['markdown', 'image', 'image']);
  // Text for any other: no extension (whatever the name), a type without an icon, a folder’s dot.
  expect(types('LICENSE', 'bin', '/r/a.ts/notes', 'main.go', 'constructor', '')).toEqual([
    'text',
    'text',
    'text',
    'text',
    'text',
    'text',
  ]);
});

it('has a drawing for every type it tells, each stating its licence', async () => {
  const svgs = import.meta.glob<string>('../src/file-icons/*.svg', {
    query: '?raw',
    import: 'default',
  });
  const types = [
    ...Object.values(NAMES),
    ...PATTERNS.map(([, type]) => type),
    ...Object.keys(EXTENSIONS),
    'image',
    'text',
    'folder',
  ];
  const missing = types.filter((type) => !(`../src/file-icons/${type}.svg` in svgs));
  expect(missing).toEqual([]);
  for (const read of Object.values(svgs)) expect(await read()).toContain('Apache 2.0 license');
});

it('is drawn in the theme’s colours, the same in both for one with no other', async () => {
  const handle = render(
    () => [fileIcon('a.ts'), fileIcon('.gitignore'), folderIcon()],
    document.body,
  );
  dispose = () => {
    handle.dispose();
  };
  const drawings = () =>
    [...document.querySelectorAll('.playground-file-icon')].map(
      (one) => getComputedStyle(one).backgroundImage,
    );
  document.documentElement.setAttribute('data-cerebro-theme', 'dark');
  const [ts, git, folder] = drawings();
  expect(new Set([ts, git, folder]).size).toBe(3);
  for (const url of [ts, git, folder]) {
    const image = new Image();
    image.src = /^url\("(.*)"\)$/.exec(url as string)?.[1] as string;
    await image.decode();
    expect(image.naturalWidth).toBe(16);
  }
  document.documentElement.setAttribute('data-cerebro-theme', 'light');
  const light = drawings();
  expect(light[0]).not.toBe(ts);
  expect(light[1]).toBe(git);
  expect(light[2]).not.toBe(folder);
});
