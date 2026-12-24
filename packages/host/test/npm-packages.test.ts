import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { packagesLacking } from '../src/npm-packages.js';

describe('a project’s npm packages', () => {
  let above: string;
  let dir: string;
  beforeEach(async () => {
    above = await mkdtemp(join(tmpdir(), 'cerebro-packages-'));
    dir = join(above, 'worktrees/one');
    await mkdir(dir, { recursive: true });
  });
  afterEach(() => rm(above, { recursive: true }));
  const put = async (path: string, what: unknown) => {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), typeof what === 'string' ? what : JSON.stringify(what));
  };
  const needs = { devDependencies: { vitest: '5.0.5' } };

  it('are none, where there are some to install', async () => {
    expect(await packagesLacking(dir)).toBeNull();
    await put('package.json', '{ "dependencies": ');
    expect(await packagesLacking(dir)).toBeNull();
    await put('package.json', { dependencies: {}, scripts: { a: 'b' } });
    expect(await packagesLacking(dir)).toBeNull();
    await put('package.json', needs);
    expect(await packagesLacking(dir)).toBe('none');
    await put('package.json', { workspaces: ['packages/*'] });
    expect(await packagesLacking(dir)).toBe('none');
  });

  it('are there by Yarn’s Plug’n’Play, or in a folder above, as Node finds them', async () => {
    await put('package.json', needs);
    await put('.pnp.cjs', '');
    expect(await packagesLacking(dir)).toBeNull();
    await rm(join(dir, '.pnp.cjs'));
    await mkdir(join(above, 'node_modules'));
    expect(await packagesLacking(dir)).toBeNull();
  });

  it('are others than npm’s lockfile asks for', async () => {
    await put('package.json', needs);
    await mkdir(join(dir, 'node_modules'));
    // Another's lockfile, or npm 6's, says nothing here.
    expect(await packagesLacking(dir)).toBeNull();
    await put('package-lock.json', { lockfileVersion: 1 });
    await put('node_modules/.package-lock.json', { packages: {} });
    expect(await packagesLacking(dir)).toBeNull();
    const packages = {
      '': { version: '1.0.0' },
      'packages/app': { version: '1.0.0' },
      'node_modules/app': { link: true },
      'node_modules/@types/node': { version: '24.0.1' },
      'node_modules/vitest': { version: '5.0.5' },
      'node_modules/vitest/node_modules/@types/node': { version: '22.0.0' },
      'node_modules/fsevents': { version: '2.0.0', optional: true },
    };
    await put('package-lock.json', { packages });
    const installed: Partial<typeof packages> = { ...packages };
    delete installed['node_modules/fsevents'];
    await put('node_modules/.package-lock.json', { packages: installed });
    expect(await packagesLacking(dir)).toBeNull();
    await put('node_modules/.package-lock.json', {
      packages: {
        'node_modules/app': { link: true },
        'node_modules/@types/node': { version: '24.0.0' },
        'node_modules/vitest/node_modules/@types/node': { version: '21.0.0' },
        'node_modules/gone': { version: '1.0.0' },
      },
    });
    expect(await packagesLacking(dir)).toEqual(['@types/node', 'vitest']);
  });
});
