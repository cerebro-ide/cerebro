import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { EARLIER_NAME, moveData, moveEarlierData } from '../src/data.js';

const folders = vi.hoisted(() => ({ appData: '', userData: '' }));
vi.mock('electron', () => ({
  app: { getPath: (name: 'appData' | 'userData') => folders[name] },
}));

/** A folder for a test, and a data folder in it holding a file. */
function place() {
  const dir = mkdtempSync(join(tmpdir(), 'cerebro-data-'));
  const data = (name: string, text: string) => {
    mkdirSync(join(dir, name));
    writeFileSync(join(dir, name, 'projects.json'), text);
  };
  const read = (name: string) => readFileSync(join(dir, name, 'projects.json'), 'utf8');
  return { dir, data, read };
}

describe('the data folder', () => {
  it('moves from the earlier name’s, with what’s in it', () => {
    const { dir, data, read } = place();
    data('Cerebro', 'kept');
    moveData(join(dir, 'Cerebro'), join(dir, 'Cerebro IDE'));
    expect(read('Cerebro IDE')).toBe('kept');
    expect(() => read('Cerebro')).toThrow();
  });

  it('moves over an empty folder, as Electron makes the app’s before it starts', () => {
    const { dir, data, read } = place();
    data('Cerebro', 'kept');
    mkdirSync(join(dir, 'Cerebro IDE'));
    moveData(join(dir, 'Cerebro'), join(dir, 'Cerebro IDE'));
    expect(read('Cerebro IDE')).toBe('kept');
  });

  it('moves once: never over the data there, and nothing when there’s none', () => {
    const { dir, data, read } = place();
    data('Cerebro', 'earlier');
    data('Cerebro IDE', 'now');
    moveData(join(dir, 'Cerebro'), join(dir, 'Cerebro IDE'));
    expect(read('Cerebro IDE')).toBe('now');
    expect(read('Cerebro')).toBe('earlier');
    moveData(join(dir, 'none'), join(dir, 'new'));
    expect(() => read('new')).toThrow();
  });

  it('stays where it is when it can’t be moved, and says why', () => {
    const { dir, data, read } = place();
    data('Cerebro', 'kept');
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // Into a folder that isn't there.
    moveData(join(dir, 'Cerebro'), join(dir, 'gone', 'Cerebro IDE'));
    expect(said).toHaveBeenCalledWith(
      expect.stringContaining("couldn't be moved"),
      expect.anything(),
    );
    said.mockRestore();
    expect(read('Cerebro')).toBe('kept');
  });

  it('moves from the system’s folder for applications’ data, to the app’s own', () => {
    const { dir, data, read } = place();
    data(EARLIER_NAME, 'kept');
    folders.appData = dir;
    folders.userData = join(dir, 'Cerebro IDE');
    moveEarlierData();
    expect(read('Cerebro IDE')).toBe('kept');
  });
});
