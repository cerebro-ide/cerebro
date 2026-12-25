import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { typescriptServer } from '@cerebro-ide/servers';
import { afterAll, describe, expect, it } from 'vitest';
import {
  classAt,
  generate,
  inheritedMembers,
  LanguageServers,
  parametersOf,
  type FileAsked,
  type Generating,
} from '../src/index.js';

const root = realpathSync(mkdtempSync(join(tmpdir(), 'cerebro-generate-')));
const put = (name: string, text: string) => {
  writeFileSync(join(root, name), text);
};
mkdirSync(root, { recursive: true });
put(
  'tsconfig.json',
  '{"compilerOptions":{"strict":true,"noImplicitOverride":true,"allowJs":true,"noEmit":true,"module":"nodenext"},"include":["*"]}',
);
put(
  'base.ts',
  `export interface Name {
  first: string;
}
export abstract class Base<T> {
  constructor(protected id: string, count?: number, ...rest: T[]) {}
  protected greet(who: Name): string {
    return who.first;
  }
  protected abstract must(o: Name): void;
  get size(): number {
    return 1;
  }
  set size(value: number) {}
  abstract get left(): string;
  over(a: string): string;
  over(a: number, b?: string): number;
  over(a: any): any {
    return a;
  }
  map<U extends object>(run: (from: T) => U): U {
    throw run;
  }
  async take({ a, b }: { a: string; b?: T }, times = 1): Promise<void> {}
  quiet(this: Base<T>): void {}
}
export interface Shape {
  area(scale: number): number;
  readonly title: string;
  note?(text: string): void;
}
`,
);
const servers = new LanguageServers([typescriptServer()], { patience: 30_000 });
afterAll(async () => {
  await servers.dispose();
  rmSync(root, { recursive: true, force: true });
});

/** A text with its caret, `|`, taken out. */
const marked = (text: string) => {
  const before = text.slice(0, text.indexOf('|')).split('\n');
  return {
    text: text.replace('|', ''),
    at: { line: before.length - 1, column: (before.at(-1) as string).length },
  };
};
/** The text with what's asked for generated, and what's at the place it says it begins. */
const made = async (name: string, source: string, generating: Omit<Generating, 'indent'>) => {
  const { text, at } = marked(source);
  const path = join(root, name);
  const done = await servers.trying(root, { path, text }, (asked) =>
    generate(asked, at, { indent: '  ', ...generating }),
  );
  return done?.text;
};
const asking = <T>(
  name: string,
  source: string,
  ask: (asked: FileAsked, at: { line: number; column: number }) => Promise<T>,
) => {
  const { text, at } = marked(source);
  return servers.trying(root, { path: join(root, name), text }, (asked) => ask(asked, at));
};

const CIRCLE = `import { Base, type Shape } from './base.js';

class Circle extends Base<string> implements Shape {
|
}
`;

describe('Generate, from TypeScript’s real server', () => {
  it('lists a class’s fields, those with accessors saying so', async () => {
    const source = `class A {
  private _x?: number;
  readonly name = 'a';
  static all: A[] = [];
  all = 2;
  #own: string;|
  run = () => 1;
  get x() { return this._x; }
  method(): void {}
  constructor(private readonly given: string) {}
}
`;
    const flags = {
      readonly: false,
      static: false,
      initialized: false,
      getter: false,
      setter: false,
    };
    expect(await asking('a.ts', source, classAt)).toEqual({
      name: 'A',
      constructed: true,
      inherits: false,
      fields: [
        { ...flags, name: '_x', accessor: 'x', getter: true },
        { ...flags, name: 'name', accessor: 'name', readonly: true, initialized: true },
        { ...flags, name: 'all', accessor: 'all', static: true, initialized: true },
        { ...flags, name: '#own', accessor: 'own' },
        { ...flags, name: 'run', accessor: 'run', initialized: true },
        { ...flags, name: 'given', accessor: 'given', readonly: true },
      ],
    });
    expect(await asking('a.ts', '|const a = 1;\n', classAt)).toBeNull();
    expect(await asking('a.ts', '|const a = 1;\n', inheritedMembers)).toBeNull();
    expect(
      await made('a.ts', '|const a = 1;\n', { what: 'constructor', names: [] }),
    ).toBeUndefined();
  });

  it('lists what a class inherits and hasn’t: to implement, or to override', async () => {
    const found = await asking('b.ts', CIRCLE, inheritedMembers);
    expect(found?.map((m) => [m.name, m.owner, m.kind, m.implement, m.optional])).toEqual([
      ['id', 'Base<string>', 'property', false, false],
      ['greet', 'Base<string>', 'method', false, false],
      ['must', 'Base<string>', 'method', true, false],
      ['size', 'Base<string>', 'property', false, false],
      ['left', 'Base<string>', 'property', true, false],
      ['over', 'Base<string>', 'method', false, false],
      ['map', 'Base<string>', 'method', false, false],
      ['take', 'Base<string>', 'method', false, false],
      ['quiet', 'Base<string>', 'method', false, false],
      ['area', 'Shape', 'method', true, false],
      ['title', 'Shape', 'property', true, false],
      ['note', 'Shape', 'method', true, true],
    ]);
    expect(found?.find((m) => m.name === 'greet')?.signature).toBe('greet(who: Name): string');
  });

  it('writes the members to implement, their types imported', async () => {
    expect(
      await made('b.ts', CIRCLE, {
        what: 'members',
        names: ['must', 'left', 'area', 'title', 'note'],
      }),
    ).toBe(`import { Base, Name, type Shape } from './base.js';

class Circle extends Base<string> implements Shape {
  protected must(o: Name): void {
    throw new Error('Method not implemented.');
  }

  get left(): string {
    throw new Error('Method not implemented.');
  }

  area(scale: number): number {
    throw new Error('Method not implemented.');
  }

  title: string;

  note(text: string): void {
    throw new Error('Method not implemented.');
  }
}
`);
  });

  it('writes the members to override, calling the base’s', async () => {
    expect(
      await made('b.ts', CIRCLE, {
        what: 'members',
        names: ['greet', 'size', 'over', 'map', 'take', 'quiet', 'id'],
      }),
    ).toBe(`import { Base, Name, type Shape } from './base.js';

class Circle extends Base<string> implements Shape {
  protected override id: string;

  protected override greet(who: Name): string {
    return super.greet(who);
  }

  override get size(): number {
    return super.size;
  }

  override set size(value: number) {
    super.size = value;
  }

  override over(a: string): string;
  override over(a: number, b?: string): number;
  override over(a: any, b?: any): any {
    return super.over(a, b);
  }

  override map<U extends object>(run: (from: string) => U): U {
    return super.map(run);
  }

  override take(param0: { a: string; b?: string | undefined; }, times?: number): Promise<void> {
    return super.take(param0, times);
  }

  override quiet(this: Base<string>): void {
    super.quiet();
  }
}
`);
  });

  it('writes a constructor: the base’s parameters, then the fields’', async () => {
    const source = CIRCLE.replace(
      '|',
      "  radius: number;\n  private _name?: string;\n  id2 = 'a';\n|",
    );
    expect(await made('b.ts', source, { what: 'constructor', names: ['radius', '_name', 'id2'] }))
      .toBe(`import { Base, type Shape } from './base.js';

class Circle extends Base<string> implements Shape {
  radius: number;
  private _name?: string;
  id2 = 'a';

  constructor(id: string, count: number | undefined, radius: number, name: string | undefined, id2: string, ...rest: string[]) {
    super(id, count, ...rest);
    this.radius = radius;
    this._name = name;
    this.id2 = id2;
  }
}
`);
  });

  it('writes accessors that override what their field did', async () => {
    const source = `abstract class Base {
  abstract size: number;
  protected abstract _x: number;
  protected abstract y: number;
}
class A extends Base {
  override size = 1;|
  protected override _x = 2;
  protected override y = 3;
}
`;
    const text = await made('o.ts', source, { what: 'getters', names: ['size', '_x', 'y'] });
    expect(text).toContain('  private _size = 1;\n');
    expect(text).toContain('  override get size(): number {\n    return this._size;');
    // Its own name kept: it still overrides, and the accessor is new.
    expect(text).toContain('  protected override _x = 2;\n');
    expect(text).toContain('  get x(): number {\n    return this._x;');
    expect(text).toContain('  protected _y = 3;\n');
    expect(text).toContain('  override get y(): number {\n    return this._y;');
  });

  it('writes getters and setters, a field named as they’d be renamed', async () => {
    const source = `class A {
  private _x?: number;
  public size = 1;|
  static count = 0;

  grow(): void {
    this.size += 1;
    const { size } = this;
  }
}
new A().size;
`;
    expect(await made('c.ts', source, { what: 'accessors', names: ['_x', 'size', 'count'] }))
      .toBe(`class A {
  private _x?: number;
  private _size = 1;

  get x(): number | undefined {
    return this._x;
  }

  set x(value: number | undefined) {
    this._x = value;
  }

  get size(): number {
    return this._size;
  }

  set size(value: number) {
    this._size = value;
  }

  static get count(): number {
    return A._count;
  }

  static set count(value: number) {
    A._count = value;
  }

  private static _count = 0;

  grow(): void {
    this._size += 1;
    const { size } = this;
  }
}
new A().size;
`);
  });
  it('writes JavaScript as the file is written: no types, no semicolons, double quotes', async () => {
    const source = `import { Base } from "./base.js"

class Dot extends Base {
  size2 = "a"
  |static #n = 1

  constructor() {
    super("a")
    this.seen = 1
  }
  again() { this.seen = 2 }
}
`;
    expect(
      await made('d.js', source, {
        what: 'members',
        names: ['greet', 'must', 'left', 'over', 'id'],
      }),
    ).toBe(`import { Base } from "./base.js"

class Dot extends Base {
  size2 = "a"
  static #n = 1

  id

  greet(who) {
    return super.greet(who)
  }

  must(o) {
    throw new Error("Method not implemented.")
  }

  get left() {
    throw new Error("Method not implemented.")
  }

  over(a, b) {
    return super.over(a, b)
  }

  constructor() {
    super("a")
    this.seen = 1
  }
  again() { this.seen = 2 }
}
`);
    expect(await made('d.js', source, { what: 'getters', names: ['size2'] }))
      .toBe(`import { Base } from "./base.js"

class Dot extends Base {
  _size2 = "a"
  static #n = 1

  get size2() {
    return this._size2
  }

  constructor() {
    super("a")
    this.seen = 1
  }
  again() { this.seen = 2 }
}
`);
    expect(await made('d.js', source, { what: 'setters', names: ['#n', 'seen'] }))
      .toBe(`import { Base } from "./base.js"

class Dot extends Base {
  size2 = "a"
  static #n = 1

  static set n(value) {
    Dot.#n = value
  }

  constructor() {
    super("a")
    this.seen = 1
  }
  again() { this.seen = 2 }
}
`);
    expect(await made('d.js', source, { what: 'constructor', names: ['size2'] }))
      .toBe(`import { Base } from "./base.js"

class Dot extends Base {
  size2 = "a"
  static #n = 1

  constructor(size2) {
    super()
    this.size2 = size2
  }

  constructor() {
    super("a")
    this.seen = 1
  }
  again() { this.seen = 2 }
}
`);
  });

  it('writes in a class with nothing in it, and between members with no line between them', async () => {
    const empty = 'class |A {}\n';
    expect(await made('e.ts', empty, { what: 'constructor', names: [] })).toBe(`class A {
  constructor() {
  }
}
`);
    const indented =
      "import { type Shape } from './base.js';\nfunction f() {\n  return class |B implements Shape {\n  };\n}";
    expect(await made('e.ts', indented, { what: 'members', names: ['note', 'title'] }))
      .toBe(`import { type Shape } from './base.js';
function f() {
  return class B implements Shape {
    title: string;

    note(text: string): void {
      throw new Error('Method not implemented.');
    }
  };
}`);
    const tight = `class C {
  a = 1;|
  protected b?: () => void;
  c?: string | undefined;
}`;
    expect(await made('e.ts', tight, { what: 'constructor', names: ['a', 'b', 'c'] }))
      .toBe(`class C {
  a = 1;

  constructor(a: number, b?: () => void, c?: string | undefined) {
    this.a = a;
    this.b = b;
    this.c = c;
  }

  protected b?: () => void;
  c?: string | undefined;
}`);
    expect(await made('e.ts', tight, { what: 'getters', names: ['b', 'c'] })).toBe(`class C {
  a = 1;

  get b(): (() => void) | undefined {
    return this._b;
  }

  get c(): string | undefined {
    return this._c;
  }

  protected _b?: () => void;
  private _c?: string | undefined;
}`);
    const blank = `class C {
  a = 1;
|
  b = 2;
}`;
    expect(await made('e.ts', blank, { what: 'setters', names: ['a'] })).toBe(`class C {
  private _a = 1;

  set a(value: number) {
    this._a = value;
  }

  b = 2;
}`);
    const last = 'class C {\n  a = 1\n  |b = 2 }';
    expect(await made('e.ts', last, { what: 'getters', names: ['a'] })).toBe(`class C {
  private _a = 1
  b = 2

  get a(): number {
    return this._a;
  }
}`);
  });

  it('writes a constructor whose fields are named as its base’s parameters', async () => {
    const source = `import { Base } from './base.js';
class D extends Base<number> {
  id: string;
  readonly at: number;|

  f() {}
}
`;
    expect(await made('f.ts', source, { what: 'constructor', names: ['id', 'at'] }))
      .toBe(`import { Base } from './base.js';
class D extends Base<number> {
  id: string;
  readonly at: number;

  constructor(id: string, count: number | undefined, idValue: string, at: number, ...rest: number[]) {
    super(id, count, ...rest);
    this.id = idValue;
    this.at = at;
  }

  f() {}
}
`);
  });

  it('writes an inherited member alone, and imports nothing it needn’t', async () => {
    put(
      'odd.ts',
      `interface Hidden { a: 1 }
export class Odd {
  set only(value: Hidden) {}
  many(...all: string[]): void;
  many(a: string, b: number): void;
  many(...all: any[]): void {}
  fine?: string;
  also = 1;
  short(a: string, b: number): void;
  short(a: string): void;
  short(a: any, b?: any): void {}
}
`,
    );
    const source = `import { Odd } from './odd.js';
class E extends Odd {
  |
  before: Missing = 1;
}
`;
    expect(
      await made('g.ts', source, {
        what: 'members',
        names: ['only', 'many', 'fine', 'also', 'short'],
      }),
    ).toBe(`import { Odd } from './odd.js';
class E extends Odd {
  override set only(value: Hidden) {
    super.only = value;
  }

  override many(...all: string[]): void;
  override many(a: string, b: number): void;
  override many(a?: any, b?: any, ...all: any[]): any {
    return super.many(a, b, ...all);
  }

  override fine?: string | undefined;
  override also: number;

  override short(a: string, b: number): void;
  override short(a: string): void;
  override short(a: any, b?: any): any {
    return super.short(a, b);
  }

  before: Missing = 1;
}
`);
  });

  it('knows what’s declared in TypeScript’s own library, and in a file open and unsaved', async () => {
    const source = 'class Wrong extends Error {\n|\n}\n';
    const members = await asking('i.ts', source, inheritedMembers);
    expect(members?.map((m) => [m.name, m.implement])).toEqual([
      ['name', false],
      ['message', false],
      ['stack', false],
      ['cause', false],
    ]);
    const declared = await servers.trying(
      root,
      { path: join(root, 'j.ts'), text: '' },
      async ({ declaring }) => [
        (await declaring(pathToFileURL(join(root, 'i.ts')).href))?.text,
        await declaring(pathToFileURL(join(root, 'none.ts')).href),
      ],
    );
    // The first was asked about above, and isn't on disk.
    expect(declared).toEqual([source.replace('|', ''), undefined]);
  });

  it('writes nothing for names the class hasn’t', async () => {
    const source = 'class A { a = 1;| }';
    expect(await made('h.ts', source, { what: 'getters', names: ['b'] })).toBeUndefined();
    expect(await made('h.ts', source, { what: 'members', names: ['b'] })).toBeUndefined();
    expect(await asking('h.ts', source, inheritedMembers)).toEqual([]);
  });
});

describe('a signature’s parameters', () => {
  it('are taken apart by the commas outside brackets', () => {
    expect(
      parametersOf(
        'a: Map<string, number>, b?: (x: "a,b", y: 1) => void, ...c: T[], { d }: { d: 1 }',
      ),
    ).toEqual([
      { name: 'a', rest: false, optional: false, type: 'Map<string, number>' },
      { name: 'b', rest: false, optional: true, type: '(x: "a,b", y: 1) => void' },
      { name: 'c', rest: true, optional: false, type: 'T[]' },
      { name: 'param3', rest: false, optional: false, type: '{ d: 1 }' },
    ]);
    // A bracket in a string, after an escaped quote, isn't one; a type not said is any.
    expect(parametersOf(String.raw`a: 'it\'s (', b,`).map((p) => [p.name, p.type])).toEqual([
      ['a', String.raw`'it\'s ('`],
      ['b', 'any'],
    ]);
    expect(parametersOf(' ')).toEqual([]);
  });
});

describe('Generate, where a server answers less', () => {
  const place = (line: number, character: number) => ({ line, character });
  const text = 'class A extends B {\n  x;\n}\n';
  const symbols = [
    {
      name: 'A',
      kind: 5,
      range: { start: place(0, 0), end: place(2, 1) },
      selectionRange: { start: place(0, 6), end: place(0, 7) },
      children: [
        {
          name: 'x',
          kind: 7,
          range: { start: place(1, 2), end: place(1, 4) },
          selectionRange: { start: place(1, 2), end: place(1, 4) },
        },
      ],
    },
  ];
  const asked = (answers: Record<string, unknown>, more: Partial<FileAsked> = {}): FileAsked => ({
    path: '/a.ts',
    text,
    typed: true,
    at: (method) => Promise.resolve(answers[method] ?? null),
    resolve: (item) => Promise.resolve(item),
    symbols: () => Promise.resolve(symbols),
    declaring: () => Promise.resolve(undefined),
    diagnostics: () => Promise.resolve([]),
    fixes: () => Promise.resolve([]),
    ...more,
  });
  const at = { line: 1, column: 3 };
  const range = { start: place(0, 6), end: place(0, 7) };

  it('takes a completion’s plain list, leaving out what has no details', async () => {
    const items = [{ label: 'no' }, { label: 'yes', detail: '(method) B.yes(): void' }];
    const listed = asked({ 'textDocument/completion': items });
    expect((await inheritedMembers(listed, at))?.map((m) => m.name)).toEqual(['yes']);
    expect(await inheritedMembers(asked({}), at)).toEqual([]);
  });

  it('takes a declaration that can’t be read, or isn’t a symbol’s, as one with no words', async () => {
    const answers = {
      'textDocument/completion': [{ label: 'yes', detail: '(method) B.yes(): void' }],
      'textDocument/definition': [{ uri: 'file:///b.ts', range }],
    };
    const reading = (of: typeof symbols): Partial<FileAsked> => ({
      declaring: () => Promise.resolve({ text: 'class A extends B {}', symbols: of }),
    });
    const whole = symbols.map((s) => ({ ...s, children: undefined })) as unknown as typeof symbols;
    for (const more of [{}, reading([]), reading(whole)]) {
      const members = await inheritedMembers(asked(answers, more), at);
      expect(members?.map((m) => m.implement)).toEqual([false]);
    }
  });

  it('takes a class with no members, and a place past the text’s end', async () => {
    const [whole] = symbols;
    const bare = { symbols: () => Promise.resolve([{ ...whole, children: undefined }]) };
    expect((await classAt(asked({}, bare as unknown as Partial<FileAsked>), at))?.fields).toEqual(
      [],
    );
    expect(await classAt(asked({}), { line: 9, column: 0 })).toBeUndefined();
  });

  it('writes any for a type it isn’t told, and a base’s parameters as none', async () => {
    const generating = { indent: '  ', names: ['x'] };
    expect((await generate(asked({}), at, { ...generating, what: 'constructor' }))?.text)
      .toBe(`class A extends B {
  x;

  constructor(x: any) {
    super();
    this.x = x;
  }
}
`);
    expect((await generate(asked({}), at, { ...generating, what: 'getters' }))?.text)
      .toBe(`class A extends B {
  private _x;

  get x(): any {
    return this._x;
  }
}
`);
  });
});
