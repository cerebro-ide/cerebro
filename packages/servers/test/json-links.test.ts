import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getLanguageService } from 'vscode-json-languageservice';
import { TextDocument } from 'vscode-languageserver-textdocument';
import { URI } from 'vscode-uri';
import { dependencyHover, jsonTarget } from '../src/json-links.js';

const json = getLanguageService({});
let root: string;
/** A path in the test's folder, as an address has it. */
const at = (path: string) => URI.file(join(root, path)).path;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'cerebro-json-'));
  const files = {
    'node_modules/@types/node/package.json': '{ "version": "24.0.1" }',
    'node_modules/vitest/package.json':
      '{ "version": "5.0.5", "description": "Next generation testing framework", "homepage": "https://vitest.dev" }',
    'node_modules/half/package.json': '{ "version": ',
    'node_modules/@tsconfig/node24/tsconfig.json': '{}',
    'app/node_modules/vitest/package.json': '{ "version": "4.0.0" }',
    'app/src/main.ts': '',
    'tsconfig.base.json': '{}',
  };
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
});
afterAll(() => rm(root, { recursive: true }));

const PACKAGE = `{
  "main": "src/main.ts",
  "dependencies": { "@types/node": "24", "gone": "1", "half": "1" },
  "devDependencies": { "vitest": "^5.0.0" },
  "config": { "dependencies": { "vitest": "src" } }
}`;

/** What `ask` says at a text in a file, its first or the one after `after`. */
const asked =
  <T>(ask: (parsed: ReturnType<typeof json.parseJSONDocument>, from: string, at: number) => T) =>
  (file: string, text: string, part: string, after = '') => {
    const document = TextDocument.create(URI.file(join(root, file)).toString(), 'json', 0, text);
    const offset = text.indexOf(part, text.indexOf(after)) + 1;
    return ask(json.parseJSONDocument(document), at(file), offset);
  };
const target = asked(jsonTarget);
const hover = asked(dependencyHover);

describe('a package.json’s dependency', () => {
  it('goes to its own package.json, from its name or its version, the nearest one', async () => {
    const types = at('node_modules/@types/node/package.json');
    expect(await target('package.json', PACKAGE, '"@types')).toBe(types);
    expect(await target('app/package.json', PACKAGE, '"24"')).toBe(types);
    expect(await target('app/package.json', PACKAGE, '"vitest')).toBe(
      at('app/node_modules/vitest/package.json'),
    );
    expect(await target('package.json', PACKAGE, '"gone')).toBeUndefined();
    // Not one of its own; nor in another file.
    expect(await target('package.json', PACKAGE, '"vitest', 'config')).toBeUndefined();
    expect(await target('package.json', PACKAGE, '"dependencies', 'config')).toBeUndefined();
    expect(await target('other.json', PACKAGE, '"vitest')).toBeUndefined();
  });

  it('says what’s installed', async () => {
    expect((await hover('package.json', PACKAGE, '"vitest'))?.text).toBe(
      '**vitest** 5.0.5, installed\n\nNext generation testing framework\n\n[https://vitest.dev](https://vitest.dev)',
    );
    const types = await hover('package.json', PACKAGE, '"24"');
    expect(types).toMatchObject({ text: '**@types/node** 24.0.1, installed', node: { length: 4 } });
    expect(await hover('package.json', PACKAGE, '"gone')).toBeUndefined();
    expect(await hover('package.json', PACKAGE, '"half')).toBeUndefined();
    expect(await hover('package.json', PACKAGE, '"main')).toBeUndefined();
  });
});

describe('a path in a JSON file', () => {
  it('goes to its file, from the file’s folder, or a package’s', async () => {
    expect(await target('app/package.json', PACKAGE, '"src/main')).toBe(at('app/src/main.ts'));
    const extending = (path: string) =>
      target('app/tsconfig.json', `{ "extends": "${path}" }`, `"${path}`);
    expect(await extending('../tsconfig.base.json')).toBe(at('tsconfig.base.json'));
    expect(await extending('@tsconfig/node24/tsconfig.json')).toBe(
      at('node_modules/@tsconfig/node24/tsconfig.json'),
    );
    expect(await extending('./vitest/package.json')).toBeUndefined();
    expect(await extending('')).toBeUndefined();
  });

  it('is a value, not a name, a number or a list', async () => {
    const text = '{ "src/main.ts": 1, "files": ["src/main.ts"] }';
    expect(await target('app/a.json', text, '"src')).toBeUndefined();
    expect(await target('app/a.json', text, ': 1')).toBeUndefined();
    expect(await target('app/a.json', text, '"src', 'files')).toBe(at('app/src/main.ts'));
    expect(await target('app/package.json', '', '')).toBeUndefined();
  });
});
