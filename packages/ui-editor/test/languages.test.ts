import '@cerebro-ide/theme/themes.css';
import { afterEach, describe, expect, it } from 'vitest';
import { codeLines, languageName, languages } from '../src/index.js';
import { codeLanguage } from '../src/languages.js';

afterEach(() => {
  document.body.replaceChildren();
});

/** What a file's text has in a colour of its own, not the text's: `word: colour`. */
function coloured(path: string, text: string): Map<string, string> {
  const line = document.createElement('div');
  line.append(...codeLines(path, text));
  document.body.append(line);
  const plain = getComputedStyle(line).color;
  return new Map(
    [...line.querySelectorAll('span')]
      .map((span) => [span.textContent.trim(), getComputedStyle(span).color] as const)
      .filter(([, colour]) => colour !== plain),
  );
}

/** A word each language colours, in a line of it. */
const SAMPLES: Record<string, [text: string, word: string]> = {
  c: ['return 1;', 'return'],
  clj: ['(def a "text")', '"text"'],
  cmake: ['set(A "text")', '"text"'],
  cpp: ['class A {};', 'class'],
  cs: ['using System;', 'using'],
  css: ['a { color: #fff; }', '#fff'],
  dart: ['final a = 1;', 'final'],
  diff: ['+added', '+added'],
  dockerfile: ['FROM node', 'FROM'],
  go: ['package main', 'package'],
  groovy: ['def a = 1', 'def'],
  hs: ['module A where', 'module'],
  html: ['<p>a</p>', 'p'],
  java: ['class A {}', 'class'],
  js: ['const a = 1;', 'const'],
  json: ['{"a": true}', 'true'],
  kt: ['fun a() {}', 'fun'],
  less: ['@a: #fff; a { color: @a; }', '#fff'],
  lua: ['local a = 1', 'local'],
  m: ['return 1;', 'return'],
  md: ['# Title', 'Title'],
  pl: ['my $a = "text";', '"text"'],
  proto: ['message A {}', 'message'],
  properties: ['# comment', '# comment'],
  ps1: ['function A {}', 'function'],
  py: ['import os', 'import'],
  r: ['if (a) 1', 'if'],
  rb: ['def a', 'def'],
  rs: ['fn a() {}', 'fn'],
  sass: ['a\n  color: #fff', '#fff'],
  scala: ['object A', 'object'],
  scss: ['$a: #fff; a { b { color: $a; } }', '#fff'],
  sh: ['# comment', '# comment'],
  sql: ['select a from b', 'select'],
  svelte: ['<p>a</p>', 'p'],
  swift: ['let a = 1', 'let'],
  toml: ['a = "text"', '"text"'],
  ts: ['interface A {}', 'interface'],
  tsx: ['const a = <p />;', 'const'],
  vue: ['<script lang="ts">interface A {}</script>', 'interface'],
  xml: ['<!-- comment -->', '<!-- comment -->'],
  yaml: ['a: "text"', '"text"'],
};

describe('the languages', () => {
  it('each colour a file of theirs', () => {
    const known = languages().filter(({ extension }) => extension !== 'txt');
    expect(known.map(({ extension }) => extension).sort()).toEqual(Object.keys(SAMPLES).sort());
    const without = Object.entries(SAMPLES).filter(
      ([extension, [text, word]]) => !coloured(`a.${extension}`, text).has(word),
    );
    expect(without).toEqual([]);
  });

  it('are known by a file’s name too', () => {
    expect(
      [
        'Dockerfile',
        'Dockerfile.dev',
        'api.Dockerfile',
        'CMakeLists.txt',
        'Gemfile',
        'Jenkinsfile',
        '.zshrc',
        '.env.local',
        '.editorconfig',
        '.prettierrc',
        'Cargo.lock',
        '/r/icon.svg',
      ].map(languageName),
    ).toEqual([
      'Dockerfile',
      'Dockerfile',
      'Dockerfile',
      'CMake',
      'Ruby',
      'Groovy',
      'Shell Script',
      'Properties',
      'Properties',
      'JSON',
      'TOML',
      'XML',
    ]);
  });

  it('are known by the names code blocks give them', () => {
    for (const name of ['typescript', 'Rust', 'golang', 'c++', 'csharp', 'sql', 'scss', 'docker']) {
      expect(codeLanguage(name), name).toBeDefined();
    }
    expect(codeLanguage('mermaid')).toBeUndefined();
  });

  it('colour a patch’s lines by what they do', () => {
    const lines = coloured('a.patch', '-old\n+new\n');
    expect(lines.get('-old')).toBeDefined();
    expect(lines.get('+new')).toBeDefined();
    expect(lines.get('-old')).not.toBe(lines.get('+new'));
  });
});
