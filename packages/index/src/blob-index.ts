// Parsed file contents, keyed by git blob hash: each distinct content is parsed once, whichever
// worktrees have it. Per blob: its definitions, and every identifier's positions, by name.

import { Language, Parser, Query, type Tree } from 'web-tree-sitter';
import { LANGUAGES, type GrammarId, type LanguageId } from './languages.js';
import { styleNamesIn } from './markup.js';
import { selectorsIn, selectorsInPage } from './selectors.js';

export interface Definition {
  name: string;
  /** From the tags query: `class`, `function`, `method`, `interface`, `type`, `constant`…; or `selector`. */
  kind: string;
  /** Zero-based. */
  line: number;
  column: number;
}

export interface Blob {
  definitions: Definition[];
  /**
   * Identifier name → positions, flattened as line, column, line, column…; a class's or an id's in
   * markup by its name in a selector (`.button`), one's from a CSS module after `moduleKey`.
   */
  identifiers: Map<string, number[]>;
}

interface Loaded {
  parser: Parser;
  tags: Query;
  identifiers: Query;
}

/**
 * What the names of a CSS module's classes are kept after: its path as it's imported, from the file
 * (`./card.module.css`); its file's name alone by another path (`@/card.module.css`), which only a
 * bundler's settings resolve.
 */
const moduleKey = (sheet: string): string =>
  sheet.startsWith('.') ? sheet : sheet.slice(sheet.lastIndexOf('/') + 1);

/** The classes and ids a file's markup names, with their positions. */
function styled(source: string): Map<string, number[]> {
  const found = new Map<string, number[]>();
  let line = 0;
  let start = 0;
  for (const { name: written, from, sheet } of styleNamesIn(source)) {
    const name = sheet === undefined ? written : `${moduleKey(sheet)}${written}`;
    for (let end = source.indexOf('\n', start); end >= 0 && end < from;) {
      line++;
      start = end + 1;
      end = source.indexOf('\n', start);
    }
    found.set(name, [...(found.get(name) ?? []), line, from - start]);
  }
  return found;
}

export class BlobIndex {
  readonly blobs = new Map<string, Blob>();

  private constructor(private readonly languages: ReadonlyMap<GrammarId, Loaded>) {}

  /** Loads the grammars: once per process, then the index parses synchronously. */
  static async create(): Promise<BlobIndex> {
    await Parser.init();
    const languages = new Map<GrammarId, Loaded>();
    for (const [id, spec] of Object.entries(LANGUAGES) as [
      GrammarId,
      (typeof LANGUAGES)[GrammarId],
    ][]) {
      const language = await Language.load(spec.wasm);
      const parser = new Parser();
      parser.setLanguage(language);
      languages.set(id, {
        parser,
        tags: new Query(language, spec.tags),
        identifiers: new Query(language, spec.identifiers),
      });
    }
    return new BlobIndex(languages);
  }

  /** Parses a file's content in a language. */
  parse(source: string, language: LanguageId): Blob {
    if (language === 'css' || language === 'html') {
      const named = language === 'css' ? selectorsIn(source) : selectorsInPage(source);
      return {
        definitions: named.map(({ name, line, column }) => ({
          name,
          kind: 'selector',
          line,
          column,
        })),
        identifiers: language === 'html' ? styled(source) : new Map<string, number[]>(),
      };
    }
    const { parser, tags, identifiers } = this.languages.get(language) as Loaded;
    // Null only without a language, and every parser here has one.
    const tree = parser.parse(source) as Tree;
    try {
      const definitions: Definition[] = [];
      for (const match of tags.matches(tree.rootNode)) {
        const name = match.captures.find((c) => c.name === 'name')?.node;
        const kind = match.captures.find((c) => c.name.startsWith('definition.'))?.name.slice(11);
        if (name && kind) {
          definitions.push({
            name: name.text,
            kind,
            line: name.startPosition.row,
            column: name.startPosition.column,
          });
        }
      }
      const ids =
        language === 'tsx' || language === 'javascript'
          ? styled(source)
          : new Map<string, number[]>();
      for (const { node } of identifiers.captures(tree.rootNode)) {
        let positions = ids.get(node.text);
        if (!positions) ids.set(node.text, (positions = []));
        positions.push(node.startPosition.row, node.startPosition.column);
      }
      return { definitions, identifiers: ids };
    } finally {
      tree.delete();
    }
  }

  /** Parses a blob unless it's indexed already; returns whether it was parsed. */
  /** Whether a blob's content is parsed already. */
  has(blob: string): boolean {
    return this.blobs.has(blob);
  }

  add(blob: string, source: () => string, language: LanguageId): boolean {
    if (this.blobs.has(blob)) return false;
    this.blobs.set(blob, this.parse(source(), language));
    return true;
  }
}
