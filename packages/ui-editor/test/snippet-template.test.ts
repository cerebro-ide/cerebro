import { describe, expect, it } from 'vitest';
import { snippetTemplate } from '../src/snippet-template.js';

describe('an LSP snippet’s template', () => {
  it.each([
    ['class="$1"', 'class="${1}"${0}'],
    ['color: $0;', 'color: ${0};'],
    ['rgb(${1:red}, ${2:green})$0', 'rgb(${1:red}, ${2:green})${0}'],
    ['${1|a\\,b,c|} ${2}', '${1:a,b} ${2}${0}'],
    // Places in a place are its text; a variable is what it's given, else nothing.
    ['${1:a ${2:b} $3}', '${1:a b }${0}'],
    ['${TM_FILENAME:x}$TM_LINE.${CLIPBOARD/(.*)/a/}', 'x.${0}'],
    // Text that would be a place.
    ['\\$1 \\\\ {$1}', '$1 \\ \\{${1}\\}${0}'],
    ['"a": ${1:{\\}}', '"a": \\{\\}${1}${0}'],
    ['a $ b', 'a $ b${0}'],
  ])('%s', (snippet, template) => {
    expect(snippetTemplate(snippet)).toBe(template);
  });
});
