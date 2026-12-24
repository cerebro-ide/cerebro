// What a JSON file's strings go to: a file by its path, as a tsconfig.json's `extends` names one; and
// in a package.json, a dependency's own package.json, as it's installed. And how its paths are
// written once files have moved.

import { readFile } from 'node:fs/promises';
import { posix as paths } from 'node:path';
import type { ASTNode, JSONDocument, StringASTNode } from 'vscode-json-languageservice';
import type { TextDocument, TextEdit } from 'vscode-languageserver-textdocument';
import { isFile, uriOf } from './addresses.js';

/** What a package.json's dependencies are listed under. */
const LISTS = new Set([
  'dependencies',
  'devDependencies',
  'peerDependencies',
  'optionalDependencies',
]);

/** The nearest file of this path in a `node_modules`, from a file's folder up, as Node looks. */
async function installed(path: string, from: string): Promise<string | undefined> {
  for (let folder = paths.dirname(from); ; folder = paths.dirname(folder)) {
    const file = paths.join(folder, 'node_modules', path);
    if (await isFile(file)) return file;
    if (folder === paths.dirname(folder)) return undefined;
  }
}

/** The dependency a package.json lists at a place, its name or its version, and what it's within. */
function dependencyAt(parsed: JSONDocument, from: string, offset: number) {
  if (paths.basename(from) !== 'package.json') return undefined;
  const node = parsed.getNodeFromOffset(offset, true);
  const property = node?.parent;
  if (property?.type !== 'property') return undefined;
  const list = (property.parent as ASTNode).parent;
  // One of the file's own, not of an object further in.
  if (list?.type !== 'property' || list.parent !== parsed.root) return undefined;
  return LISTS.has(list.keyNode.value)
    ? { name: property.keyNode.value, node: node as ASTNode }
    : undefined;
}

/** Whether a node is a string that's a value, not a property's name. */
const isValue = (node: ASTNode | undefined): node is StringASTNode =>
  node?.type === 'string' && !(node.parent?.type === 'property' && node.parent.keyNode === node);

/** The strings in a node, but properties' names. */
function* valuesIn(node: ASTNode | undefined): Generator<StringASTNode> {
  if (isValue(node)) yield node;
  for (const child of node?.children ?? []) yield* valuesIn(child);
}

/** npm's own files, whose paths are its packages', and which it writes itself. */
const LOCKS = new Set(['package-lock.json', 'npm-shrinkwrap.json']);

/**
 * How a JSON file's paths change as files move (`moves`, from and to): those of a file that moves,
 * and, when it moves itself (from `from`), those of any file that's there. A path is a string with a
 * folder or an extension: a word that a file's also named is left.
 */
export async function movedPaths(
  document: TextDocument,
  parsed: JSONDocument,
  from: string,
  moves: ReadonlyMap<string, string>,
  isThere: (path: string) => Promise<boolean>,
): Promise<TextEdit[]> {
  if (LOCKS.has(paths.basename(from))) return [];
  const values = [...valuesIn(parsed.root)].filter(
    ({ value }) => /\/|\.\w+$/.test(value) && !value.startsWith('/'),
  );
  const toFrom = moves.get(from);
  const edits: TextEdit[] = [];
  for (const { value, offset, length } of values) {
    const target = paths.join(paths.dirname(from), value);
    const toTarget = moves.get(target) ?? target;
    if (toTarget === target && !(toFrom && (await isThere(target)))) continue;
    const now = paths.relative(paths.dirname(toFrom ?? from), toTarget);
    if (now === paths.normalize(value)) continue;
    // One that starts with a dot keeps one: without, a tsconfig.json's is a package's.
    const path = value.startsWith('.') && !now.startsWith('../') ? `./${now}` : now;
    edits.push({
      range: {
        start: document.positionAt(offset + 1),
        end: document.positionAt(offset + length - 1),
      },
      newText: JSON.stringify(path).slice(1, -1),
    });
  }
  return edits;
}

/** The file that what's at a place goes to, by its path; undefined if it goes to none. */
export async function jsonTarget(
  parsed: JSONDocument,
  from: string,
  offset: number,
): Promise<string | undefined> {
  const dependency = dependencyAt(parsed, from, offset);
  if (dependency) return installed(`${dependency.name}/package.json`, from);
  const node = parsed.getNodeFromOffset(offset, true);
  if (!isValue(node) || node.value === '') return undefined;
  const file = paths.join(paths.dirname(from), node.value);
  if (await isFile(file)) return file;
  // As a tsconfig.json extends a package's.
  return /^\.{0,2}\//.test(node.value) ? undefined : installed(node.value, from);
}

/** What a dependency is, in Markdown, as it's installed; and where it's said of. */
export async function dependencyHover(
  parsed: JSONDocument,
  from: string,
  offset: number,
): Promise<{ text: string; node: ASTNode } | undefined> {
  const dependency = dependencyAt(parsed, from, offset);
  const file = dependency && (await installed(`${dependency.name}/package.json`, from));
  if (!file) return undefined;
  const { name, node } = dependency;
  try {
    const {
      version,
      description,
      homepage = '',
    } = JSON.parse(await readFile(uriOf(file).fsPath, 'utf8')) as Record<string, unknown>;
    const site = String(homepage);
    const said = [
      `**${name}** ${String(version)}, installed`,
      description,
      /^https?:\/\/[^\s()<>[\]]+$/.test(site) && `[${site}](${site})`,
    ];
    return { text: said.filter(Boolean).join('\n\n'), node };
  } catch {
    // Not JSON, as while it's being written.
    return undefined;
  }
}
