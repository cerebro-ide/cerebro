import { mkdirSync, mkdtempSync, realpathSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { bytesIfThere, differingFiles, foldersIn } from '../src/folder-changes.js';
import { folderFiles } from '../src/index.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-folder-changes-')));
const write = (path: string, text: string) => {
  mkdirSync(join(root, path, '..'), { recursive: true });
  writeFileSync(join(root, path), text);
};
write('a/same.ts', 'x');
write('b/same.ts', 'x');
write('a/deep/changed.ts', '1');
write('b/deep/changed.ts', '2');
write('a/gone.ts', '');
write('b/new.ts', '');
write('a/huge.bin', '');
truncateSync(join(root, 'a/huge.bin'), 200 * 1024 * 1024);
write('b/huge.bin', '');

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('two folders compared', () => {
  it('lists the files that differ, by their names in the right one', async () => {
    const folders = { left: join(root, 'a'), right: 'b' };
    expect(await differingFiles(root, folders, (folder) => folderFiles(folder))).toEqual([
      { path: 'b/deep/changed.ts', status: 'modified' },
      { path: 'b/gone.ts', status: 'deleted' },
      { path: 'b/huge.bin', status: 'modified' },
      { path: 'b/new.ts', status: 'added' },
    ]);
  });

  it('leaves out what’s no file in either, and fails for one that can’t be read', async () => {
    // As git lists a submodule: a folder.
    const list = () => Promise.resolve(['deep']);
    expect(await differingFiles(root, { left: join(root, 'a'), right: 'b' }, list)).toEqual([]);
    const odd = () => Promise.resolve(['nul\0name']);
    await expect(
      differingFiles(root, { left: join(root, 'a'), right: 'b' }, odd),
    ).rejects.toThrow();
    expect(await bytesIfThere(join(root, 'a/nowhere'))).toBeUndefined();
  });

  it('are named together, whatever’s in their paths', () => {
    expect(foldersIn('folders:b%3Ac/d:C:\\a')).toEqual({ left: 'C:\\a', right: 'b:c/d' });
    expect(foldersIn('refs/heads/main')).toBeUndefined();
  });
});
