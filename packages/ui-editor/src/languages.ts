// The language for a file, by its name or its extension: the target languages of the first version
// (TypeScript and JavaScript, HTML, CSS, JSON, Markdown, Bash, Python, YAML), Sass and Less, and
// others that are only coloured, by CodeMirror's legacy modes, as WebStorm colours files it has no
// support for by its TextMate bundles.

import { css } from '@codemirror/lang-css';
import { html } from '@codemirror/lang-html';
import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { less } from '@codemirror/lang-less';
import { markdown } from '@codemirror/lang-markdown';
import { python } from '@codemirror/lang-python';
import { sass } from '@codemirror/lang-sass';
import { yaml } from '@codemirror/lang-yaml';
import {
  indentNodeProp,
  Language,
  LanguageSupport,
  LRLanguage,
  StreamLanguage,
  type StreamParser,
  type TreeIndentContext,
} from '@codemirror/language';
import {
  c,
  cpp,
  csharp,
  dart,
  java,
  kotlin,
  objectiveC,
  scala,
} from '@codemirror/legacy-modes/mode/clike';
import { clojure } from '@codemirror/legacy-modes/mode/clojure';
import { cmake } from '@codemirror/legacy-modes/mode/cmake';
import { diff } from '@codemirror/legacy-modes/mode/diff';
import { dockerFile } from '@codemirror/legacy-modes/mode/dockerfile';
import { go } from '@codemirror/legacy-modes/mode/go';
import { groovy } from '@codemirror/legacy-modes/mode/groovy';
import { haskell } from '@codemirror/legacy-modes/mode/haskell';
import { lua } from '@codemirror/legacy-modes/mode/lua';
import { perl } from '@codemirror/legacy-modes/mode/perl';
import { powerShell } from '@codemirror/legacy-modes/mode/powershell';
import { properties } from '@codemirror/legacy-modes/mode/properties';
import { protobuf } from '@codemirror/legacy-modes/mode/protobuf';
import { r } from '@codemirror/legacy-modes/mode/r';
import { ruby } from '@codemirror/legacy-modes/mode/ruby';
import { rust } from '@codemirror/legacy-modes/mode/rust';
import { shell } from '@codemirror/legacy-modes/mode/shell';
import { standardSQL } from '@codemirror/legacy-modes/mode/sql';
import { swift } from '@codemirror/legacy-modes/mode/swift';
import { toml } from '@codemirror/legacy-modes/mode/toml';
import { xml } from '@codemirror/legacy-modes/mode/xml';
import type { Extension } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';

/**
 * The tags whose children aren't indented, as IntelliJ's HTML code style has them by default
 * (`HtmlCodeStyleSettings.HTML_DO_NOT_INDENT_CHILDREN_OF`, read from its source).
 */
const NOT_INDENTED = new Set(['html', 'body', 'thead', 'tbody', 'tfoot']);

/** A tag's indent for what it holds: CodeMirror's, none for `NOT_INDENTED`'s. */
function elementIndent(context: TreeIndentContext): number | null {
  const after = (/^(\s*)(<\/)?/.exec(context.textAfter) as RegExpExecArray)[0];
  if (context.node.to <= context.pos + after.length) return context.continue();
  // Lezer's element starts with its start tag, which has its name (`<` alone is no element).
  const name = (context.node.firstChild as SyntaxNode).getChild('TagName') as SyntaxNode;
  const tag = context.state.sliceDoc(name.from, name.to).toLowerCase();
  const inner = after.includes('</') || NOT_INDENTED.has(tag) ? 0 : context.unit;
  return context.lineIndent(context.node.from) + inner;
}

/** CodeMirror's HTML, its tags' children indented as IntelliJ's. */
function htmlSupport(): LanguageSupport {
  const support = html();
  const language = (support.language as LRLanguage).configure({
    props: [indentNodeProp.add({ Element: elementIndent })],
  });
  return new LanguageSupport(language, support.support);
}

/** A language: its name, as IntelliJ's file types (a claim: not all measured), and its support. */
interface Known {
  name: string;
  /** The extensions it's for, the first what a new file of it gets. */
  extensions: string;
  support: () => Extension;
}

const typed = (jsx: boolean) => () => javascript({ typescript: true, jsx });
/** A language of CodeMirror's legacy modes: coloured, with its comments. */
const mode = (parser: StreamParser<unknown>) => () => StreamLanguage.define(parser);

const LANGUAGES: readonly Known[] = [
  { name: 'TypeScript', extensions: 'ts mts cts', support: typed(false) },
  { name: 'TypeScript JSX', extensions: 'tsx', support: typed(true) },
  { name: 'JavaScript', extensions: 'js mjs cjs', support: () => javascript() },
  { name: 'JavaScript', extensions: 'jsx', support: () => javascript({ jsx: true }) },
  { name: 'JSON', extensions: 'json jsonc json5 jsonl webmanifest', support: () => json() },
  { name: 'CSS', extensions: 'css', support: () => css() },
  { name: 'SCSS', extensions: 'scss', support: () => sass() },
  { name: 'Sass', extensions: 'sass', support: () => sass({ indented: true }) },
  { name: 'Less', extensions: 'less', support: () => less() },
  { name: 'HTML', extensions: 'html htm xhtml', support: htmlSupport },
  { name: 'Vue', extensions: 'vue', support: htmlSupport },
  { name: 'Svelte', extensions: 'svelte', support: htmlSupport },
  { name: 'Markdown', extensions: 'md markdown mdx', support: () => markdown() },
  { name: 'Python', extensions: 'py pyi pyw', support: () => python() },
  { name: 'YAML', extensions: 'yaml yml', support: () => yaml() },
  { name: 'Shell Script', extensions: 'sh bash zsh', support: mode(shell) },
  { name: 'C', extensions: 'c h', support: mode(c) },
  { name: 'C++', extensions: 'cpp cc cxx hpp hh hxx', support: mode(cpp) },
  { name: 'C#', extensions: 'cs', support: mode(csharp) },
  { name: 'Clojure', extensions: 'clj cljs cljc edn', support: mode(clojure) },
  { name: 'CMake', extensions: 'cmake', support: mode(cmake) },
  { name: 'Dart', extensions: 'dart', support: mode(dart) },
  { name: 'Diff', extensions: 'diff patch', support: mode(diff) },
  { name: 'Dockerfile', extensions: 'dockerfile', support: mode(dockerFile) },
  { name: 'Go', extensions: 'go', support: mode(go) },
  { name: 'Groovy', extensions: 'groovy gradle', support: mode(groovy) },
  { name: 'Haskell', extensions: 'hs', support: mode(haskell) },
  { name: 'Java', extensions: 'java', support: mode(java) },
  { name: 'Kotlin', extensions: 'kt kts', support: mode(kotlin) },
  { name: 'Lua', extensions: 'lua', support: mode(lua) },
  { name: 'Objective-C', extensions: 'm mm', support: mode(objectiveC) },
  { name: 'Perl', extensions: 'pl pm', support: mode(perl) },
  { name: 'PowerShell', extensions: 'ps1 psm1 psd1', support: mode(powerShell) },
  { name: 'Properties', extensions: 'properties ini cfg conf', support: mode(properties) },
  { name: 'Protocol Buffer', extensions: 'proto', support: mode(protobuf) },
  { name: 'R', extensions: 'r', support: mode(r) },
  { name: 'Ruby', extensions: 'rb gemspec rake', support: mode(ruby) },
  { name: 'Rust', extensions: 'rs', support: mode(rust) },
  { name: 'Scala', extensions: 'scala sc', support: mode(scala) },
  { name: 'SQL', extensions: 'sql', support: mode(standardSQL) },
  { name: 'Swift', extensions: 'swift', support: mode(swift) },
  { name: 'TOML', extensions: 'toml', support: mode(toml) },
  { name: 'XML', extensions: 'xml svg xsd xsl xslt plist', support: mode(xml) },
];

const BY_EXTENSION = new Map(
  LANGUAGES.flatMap((known) => known.extensions.split(' ').map((one) => [one, known] as const)),
);

/** Files known by their names, in lower case, by an extension of the language they're in. */
const NAMES: readonly (readonly [RegExp, string])[] = [
  [/^(?:.+\.)?(?:docker|container)file(?:\..+)?$/, 'dockerfile'],
  [/^cmakelists\.txt$/, 'cmake'],
  [/^(?:gemfile|rakefile)$/, 'rb'],
  [/^jenkinsfile$/, 'groovy'],
  [/^\.(?:bashrc|bash_profile|bash_aliases|profile|zshrc|zprofile|zshenv)$/, 'sh'],
  [/^\.(?:env(?:\..+)?|editorconfig|npmrc|gitconfig|gitmodules)$/, 'properties'],
  [/^\.(?:babelrc|eslintrc|prettierrc|stylelintrc|swcrc)$/, 'json'],
  [/^(?:cargo|poetry|uv)\.lock$/, 'toml'],
];

/** A file's language, by its name, else its extension; undefined for plain text. */
function languageOf(path: string): Known | undefined {
  // The file's name: split always gives at least one part.
  const name = (path.split(/[\\/]/).at(-1) as string).toLowerCase();
  const named = NAMES.find(([pattern]) => pattern.test(name))?.[1];
  if (named !== undefined) return BY_EXTENSION.get(named);
  const dot = name.lastIndexOf('.');
  return dot <= 0 ? undefined : BY_EXTENSION.get(name.slice(dot + 1));
}

/** The language support for a file, by its name; undefined for plain text. */
export function languageFor(path: string): Extension | undefined {
  return languageOf(path)?.support();
}

/** A file's language's name, as the status bar shows it: Plain Text for one without. */
export function languageName(path: string): string {
  return languageOf(path)?.name ?? 'Plain Text';
}

/**
 * Each language once, by its name, with its extensions, the first what a new scratch file of it gets;
 * Plain Text's `txt` among them, by name.
 */
export function languages(): { name: string; extension: string; extensions: string[] }[] {
  const named = new Map([['Plain Text', ['txt']]]);
  for (const { name, extensions } of LANGUAGES) {
    named.set(name, [...(named.get(name) ?? []), ...extensions.split(' ')]);
  }
  return [...named]
    .map(([name, extensions]) => ({ name, extension: extensions[0] as string, extensions }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Code blocks' names for the languages that aren't their extensions (Markdown's fences). */
const FENCES: Readonly<Record<string, string>> = {
  typescript: 'ts',
  javascript: 'js',
  python: 'py',
  shell: 'sh',
  console: 'sh',
  'c++': 'cpp',
  'c#': 'cs',
  csharp: 'cs',
  docker: 'dockerfile',
  golang: 'go',
  kotlin: 'kt',
  powershell: 'ps1',
  protobuf: 'proto',
  ruby: 'rb',
  rust: 'rs',
};

/** The language of a code block, by the name it's given (`typescript`, `py`); undefined if unknown. */
export function codeLanguage(name: string): Language | undefined {
  const key = name.toLowerCase();
  return parserOf(BY_EXTENSION.get(FENCES[key] ?? key)?.support());
}

/** A file's language, by its name, to parse its text with; undefined for plain text. */
export function fileLanguage(path: string): Language | undefined {
  return parserOf(languageOf(path)?.support());
}

/** The language of a support: a LanguageSupport's, or the language itself (Bash's). */
function parserOf(support: Extension | undefined): Language | undefined {
  return support instanceof LanguageSupport ? support.language : (support as Language | undefined);
}
