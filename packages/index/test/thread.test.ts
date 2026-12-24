import { EventEmitter } from 'node:events';
import { MessageChannel } from 'node:worker_threads';
import { describe, expect, it, vi } from 'vitest';
import {
  answerOn,
  BlobIndex,
  parsingThreads,
  Thread,
  THREADED,
  type Source,
  type ThreadPort,
} from '../src/index.js';

/** The end of a thread that never answers, to end as a test says. */
class Silent extends EventEmitter {
  readonly asked: unknown[] = [];
  terminate = vi.fn();
  unref(): void {
    // Nothing to let go of.
  }
  postMessage(value: unknown): void {
    this.asked.push(value);
  }
}

/** Ends joined as two threads' are, the other answering with `answer`. */
function joined(answer: (asked: never) => unknown) {
  const { port1, port2 } = new MessageChannel();
  answerOn(port2, answer);
  port2.unref();
  return { here: port1, there: port2 };
}

describe('a thread', () => {
  it('answers each question, as it fails too, and says what it wasn’t asked', async () => {
    const said = vi.fn();
    const { here, there } = joined((asked: number) => {
      if (asked < 0) throw new Error('Less than nothing');
      return asked === 0 ? Promise.reject(new Error('Nothing')) : new Map([['twice', asked * 2]]);
    });
    const thread = new Thread<number>(() => here, said);
    there.postMessage({ said: ['on its way'] });
    const answers = await Promise.allSettled([1, 0, 2, -1].map((n) => thread.ask(n)));
    expect(answers).toMatchObject([
      { value: new Map([['twice', 2]]) },
      { reason: { message: 'Nothing' } },
      { value: new Map([['twice', 4]]) },
      { reason: { message: 'Less than nothing' } },
    ]);
    expect(said).toHaveBeenCalledExactlyOnceWith(['on its way']);
  });

  it('fails what’s asked when it ends, and is started again by the next question', async () => {
    const started: Silent[] = [];
    const thread = new Thread<string>(() => {
      started.push(new Silent());
      return started.at(-1) as Silent;
    });
    const first = thread.ask('a');
    started[0]?.emit('error', new Error('Out of memory'));
    await expect(first).rejects.toThrow('Out of memory');
    const second = thread.ask('b');
    // The first's exit, after its error, isn't the second's; nor is its late answer.
    started[0]?.emit('exit', 1);
    started[1]?.emit('message', { id: 1, result: 'late' });
    started[1]?.emit('message', { id: 1, error: new Error('late') });
    // Nobody listens for what it says unasked.
    started[1]?.emit('message', { said: 'on its way' });
    started[1]?.emit('message', { id: 2, result: 'b' });
    expect(await second).toBe('b');
    const third = thread.ask('c');
    started[1]?.emit('exit', 0);
    await expect(third).rejects.toThrow('The thread ended before it answered');
    expect(started).toHaveLength(2);
  });
});

describe('parsing in threads', () => {
  const ends = vi.fn();
  const parser = (index: BlobIndex) => (): ThreadPort & { terminate(): void } =>
    Object.assign(
      joined((sources: Source[]) => sources.map((s) => index.parse(s.text, s.language))).here,
      { terminate: ends },
    );

  it('is for many files, with processors to spare, and ends its threads', async () => {
    const start = parser(await BlobIndex.create());
    expect(parsingThreads(THREADED - 1, start, 8)).toBeUndefined();
    expect(parsingThreads(THREADED, start, 2)).toBeUndefined();
    expect(parsingThreads(THREADED, start, 3)?.lanes).toBe(2);
    const parsing = parsingThreads(THREADED, start, 64);
    expect(parsing?.lanes).toBe(4);
    const parse = (text: string) => parsing?.parse([{ text, language: 'typescript' }]);
    const found = await Promise.all([parse('class A {}'), parse('class B {}')]);
    expect(found.map((blobs) => blobs?.[0]?.definitions[0]?.name)).toEqual(['A', 'B']);
    parsing?.end();
    // Those that were needed.
    expect(ends).toHaveBeenCalledTimes(2);
  });

  it('fails where a thread can’t start: here, from source, its entry isn’t built', async () => {
    const parsing = parsingThreads(THREADED, undefined, 8);
    await expect(parsing?.parse([])).rejects.toThrow('parse-main.js');
    parsing?.end();
  });
});

it('a parsing thread’s entry answers with what files define', async () => {
  const { port1, port2 } = new MessageChannel();
  vi.doMock('node:worker_threads', async (original) => ({
    ...(await original<object>()),
    parentPort: port2,
  }));
  await import('../src/parse-main.js');
  const thread = new Thread<Source[]>(() => port1);
  expect(await thread.ask([{ text: 'class A {}', language: 'typescript' }])).toMatchObject([
    { definitions: [{ name: 'A', kind: 'class' }] },
  ]);
  port1.close();
});
