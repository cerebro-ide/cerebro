// Asking another thread, and answering there: a question at a time or many, each answered by its
// number. A thread is started by the first question, and again by the next once it has ended.

/** One end of what joins two threads: Node's `Worker`, `parentPort` or `MessagePort`. */
export interface ThreadPort {
  postMessage(value: unknown): void;
  on(event: string, listener: (value: unknown) => void): unknown;
  unref(): void;
}

type Answer = { id: number } & ({ result: unknown } | { error: Error });

/** Answers what's asked at the other end; an answer may be a promise. */
export function answerOn(port: ThreadPort, answer: (asked: never) => unknown): void {
  port.on('message', (message) => {
    const { id, asked } = message as { id: number; asked: never };
    void new Promise((resolve) => {
      resolve(answer(asked));
    }).then(
      (result) => {
        port.postMessage({ id, result } satisfies Answer);
      },
      (error: unknown) => {
        port.postMessage({ id, error: error as Error } satisfies Answer);
      },
    );
  });
}

export class Thread<T> {
  #port: ThreadPort | undefined;
  #count = 0;
  readonly #waiting = new Map<
    number,
    { resolve: (result: never) => void; reject: (error: Error) => void }
  >();

  constructor(
    private readonly start: () => ThreadPort,
    /** Given what it says unasked (`{ said }`). */
    private readonly said: (said: never) => void = () => undefined,
  ) {}

  /** Asks it; rejects as its answer does, or when it ends before it answers. */
  ask<R>(asked: T): Promise<R> {
    this.#port ??= this.#started();
    const id = ++this.#count;
    const answered = new Promise<R>((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject });
    });
    this.#port.postMessage({ id, asked });
    return answered;
  }

  #started(): ThreadPort {
    const port = this.start();
    port.on('message', (message) => {
      if ('said' in (message as object)) {
        this.said((message as { said: never }).said);
        return;
      }
      const answer = message as Answer;
      const asked = this.#waiting.get(answer.id);
      this.#waiting.delete(answer.id);
      if ('error' in answer) asked?.reject(answer.error);
      else asked?.resolve(answer.result as never);
    });
    const ended = (error: Error) => {
      // An error is followed by its exit, when another may have been started.
      if (this.#port !== port) return;
      this.#port = undefined;
      const waiting = [...this.#waiting.values()];
      this.#waiting.clear();
      for (const { reject } of waiting) reject(error);
    };
    port.on('error', (error) => {
      ended(error as Error);
    });
    port.on('exit', () => {
      ended(new Error('The thread ended before it answered'));
    });
    // Not what keeps the process running.
    port.unref();
    return port;
  }
}
