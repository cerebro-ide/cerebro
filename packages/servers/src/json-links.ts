// What a JSON file's strings go to: a file by its path, as a tsconfig.json's `extends` names one; and
// in a package.json, a dependency's own package.json, as it's installed.

import { readFile } from 'node:fs/promises';
import { posix as paths } from 'node:path';
import type { ASTNode, JSONDocument } from 'vscode-json-languageservice';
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

/** The file that what's at a place goes to, by its path; undefined if it goes to none. */
export async function jsonTarget(
  parsed: JSONDocument,
  from: string,
  offset: number,
): Promise<string | undefined> {
  const dependency = dependencyAt(parsed, from, offset);
  if (dependency) return installed(`${dependency.name}/package.json`, from);
  const node = parsed.getNodeFromOffset(offset, true);
  if (node?.type !== 'string' || node.value === '') return undefined;
  if (node.parent?.type === 'property' && node.parent.keyNode === node) return undefined;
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
