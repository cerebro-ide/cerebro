import { Settings, SettingsLayer, type SettingValue } from '@cerebro-ide/settings';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { keepEncoding } from '../src/chosen-encodings.js';
import { committedOf } from '../src/committed.js';
import { useProjects } from '../src/environments.js';
import { readState } from '../src/repository-state.js';
import { registry } from '../src/settings.js';
import { FakeHost, project } from './fakes.js';

let refs: string | undefined;
let answer: () => unknown = () => 'was';
const host = new FakeHost({
  'git.state': () => ({ conflicts: false, ...(refs === undefined ? {} : { refs }) }),
  'git.committed': () => answer(),
});
const asked = () => host.params('git.committed');
/** The repository's refs change, seen as its state is read. */
const move = async (to: string) => {
  refs = to;
  await readState('/r');
};

const global = new SettingsLayer(registry, 'global');
const settings = new Settings(registry, {
  global,
  repo: new SettingsLayer(registry, 'repo'),
  worktree: new SettingsLayer(registry, 'worktree'),
});
const set = (id: string, value: SettingValue) => global.set(id, value);

let dispose: (() => void) | undefined;
const open = () => {
  const file = committedOf('/r', 'src/a.ts', settings);
  dispose = file.dispose;
  return file.committed;
};

beforeAll(() => {
  useProjects([project('/r', host)]);
});

afterEach(() => {
  dispose?.();
  answer = () => 'was';
  global.load({});
  host.asked.length = 0;
  vi.restoreAllMocks();
});

describe('a file as last committed', () => {
  it('is read once the repository’s refs are known, and again as they change', async () => {
    const committed = open();
    expect(asked()).toEqual([]);
    await move('one');
    await expect.poll(committed).toEqual({ text: 'was', stripe: true, whitespace: false });
    expect(asked()).toEqual([{ path: '/r', file: 'src/a.ts' }]);
    answer = () => 'committed since';
    await move('two');
    await expect.poll(() => committed()?.text).toBe('committed since');
    // The last commit hasn't it any more.
    answer = () => null;
    await move('three');
    await expect.poll(committed).toBeUndefined();
  });

  it('is read in the encoding chosen for the file, again as one is', async () => {
    const committed = open();
    await expect.poll(() => committed()?.text).toBe('was');
    keepEncoding('/r/src/a.ts', 'windows-1255');
    await expect
      .poll(() => asked().at(-1))
      .toEqual({ path: '/r', file: 'src/a.ts', chosen: 'windows-1255' });
    keepEncoding('/r/src/a.ts', 'utf-8');
    await expect.poll(() => asked().at(-1)).toEqual({ path: '/r', file: 'src/a.ts' });
  });

  it('is the last asked for, whichever answer comes last; none once its editor’s closed', async () => {
    const answers: ((text: string) => void)[] = [];
    answer = () => new Promise((resolve) => answers.push(resolve));
    const committed = open();
    await expect.poll(() => answers.length).toBe(1);
    await move('four');
    await expect.poll(() => answers.length).toBe(2);
    answers[1]?.('new');
    await expect.poll(() => committed()?.text).toBe('new');
    answers[0]?.('old');
    await new Promise((resolve) => setTimeout(resolve));
    expect(committed()?.text).toBe('new');
    await move('five');
    await expect.poll(() => answers.length).toBe(3);
    dispose?.();
    answers[2]?.('late');
    await new Promise((resolve) => setTimeout(resolve));
    expect(committed()?.text).toBe('new');
    await move('six');
    expect(answers).toHaveLength(3);
  });

  it('is marked as the settings say, or not', async () => {
    const committed = open();
    await expect.poll(committed).toBeDefined();
    set('vcs.stripeMarkers', false);
    set('vcs.whitespaceMarkers', true);
    expect(committed()).toEqual({ text: 'was', stripe: false, whitespace: true });
    set('vcs.gutterMarkers', false);
    expect(committed()).toBeUndefined();
  });

  it('is none when it can’t be read, which is logged', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    answer = () => {
      throw new Error('no git');
    };
    const committed = open();
    await expect
      .poll(() => error.mock.calls[0]?.[0] as unknown)
      .toBe('Reading the file as last committed failed');
    expect(committed()).toBeUndefined();
  });
});
