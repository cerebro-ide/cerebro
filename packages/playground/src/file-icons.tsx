// A file's icon by its type: IntelliJ's own (its new UI's, https://intellij-icons.jetbrains.design,
// under Apache 2.0: `public/licenses/intellij-icons.txt`, in the app too), as published, each in
// the light theme's colours and, where it has another, the dark's (`_dark`). Only those whose file
// states the licence are here: the types without one (Go, Rust, Sass, Vue…) show as text.
//
// Each is a background, not an element's own shapes: the theme chooses which of the two is drawn
// (playground.css), and nothing in one page's icons shares an id with another's.
import { isImage } from './images.js';

const URLS = import.meta.glob<string>('./file-icons/*.svg', {
  eager: true,
  query: '?url',
  import: 'default',
});

/** Files with an icon of their own, by their name in lower case. */
export const NAMES: Record<string, string> = {
  '.editorconfig': 'editorConfig',
  '.gitattributes': 'gitignore',
  '.gitignore': 'gitignore',
  '.gitmodules': 'gitignore',
  '.npmrc': 'npm',
  'package-lock.json': 'npm',
  'package.json': 'npm',
};

/** Files with an icon of their own, by how their name in lower case looks. */
export const PATTERNS: readonly (readonly [RegExp, string])[] = [
  [/^\..+ignore$/, 'ignored'],
  [/^(\.eslintrc(\..+)?|eslint\.config\.[cm]?[jt]s)$/, 'eslint'],
  [/^(\.prettierrc(\..+)?|\.?prettier\.config\.[cm]?[jt]s)$/, 'prettier'],
  [/^vitest\.(config|workspace)\.[cm]?[jt]s$/, 'vitest'],
  [/^\.env(\..+)?$/, 'config'],
  [/[.-]schema\.json$/, 'jsonSchema'],
  [/\.gradle(\.kts)?$/, 'gradle'],
  [/\.(test|spec)\.tsx$/, 'tsxTest'],
  [/\.(test|spec)\.[cm]?ts$/, 'tsTest'],
  [/\.(test|spec)\.jsx$/, 'jsxTest'],
  [/\.(test|spec)\.[cm]?js$/, 'jsTest'],
];

/** Each icon's extensions. */
export const EXTENSIONS: Record<string, string> = {
  archive: '7z bz2 gz jar rar tar tgz war xz zip',
  binaryData: 'a bin class dll dylib exe node o pyc so wasm',
  config: 'cfg conf ini',
  css: 'css',
  csv: 'csv tsv',
  font: 'eot otf ttf woff woff2',
  graphql: 'gql graphql',
  groovy: 'groovy',
  html: 'htm html',
  http: 'http rest',
  image: 'icns svg tif tiff',
  java: 'java',
  javaScript: 'cjs js mjs',
  json: 'json json5 jsonc jsonl webmanifest',
  jsx: 'jsx',
  kotlin: 'kt kts',
  less: 'less',
  markdown: 'markdown md mdx',
  patch: 'diff patch',
  perl: 'pl pm',
  php: 'php',
  properties: 'properties',
  python: 'py pyi pyw',
  ruby: 'gemspec rb',
  shell: 'bash bat cmd fish ps1 sh zsh',
  sourceMap: 'map',
  sql: 'sql',
  terraform: 'tf tfvars',
  toml: 'toml',
  tsx: 'tsx',
  typeScript: 'cts mts ts',
  xhtml: 'xhtml',
  xml: 'plist xml xsd xsl xslt',
  yaml: 'yaml yml',
};
const BY_EXTENSION = new Map(
  Object.entries(EXTENSIONS).flatMap(([type, all]) => all.split(' ').map((one) => [one, type])),
);

/**
 * A file's type, its icon's name: by its name first, then how the name looks, then its extension;
 * text for any other.
 */
export function fileType(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  return (
    (Object.hasOwn(NAMES, name) ? NAMES[name] : undefined) ??
    PATTERNS.find(([pattern]) => pattern.test(name))?.[1] ??
    BY_EXTENSION.get(/\.([^.]+)$/.exec(name)?.[1] ?? '') ??
    (isImage(name) ? 'image' : 'text')
  );
}

function drawn(type: string): Element {
  const element = (
    <span class="playground-file-icon" data-type={type} aria-hidden="true" />
  ) as HTMLElement;
  const light = URLS[`./file-icons/${type}.svg`] as string;
  const dark = URLS[`./file-icons/${type}_dark.svg`] ?? light;
  element.style.setProperty('--file-icon-light', `url("${light}")`);
  element.style.setProperty('--file-icon-dark', `url("${dark}")`);
  return element;
}

/** A file's icon, by its path or its name. */
export const fileIcon = (path: string): Element => drawn(fileType(path));

/** A folder's icon where files are listed: IntelliJ's, the same for every folder. */
export const folderIcon = (): Element => drawn('folder');
