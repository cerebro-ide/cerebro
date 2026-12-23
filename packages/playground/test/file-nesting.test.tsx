import '../src/playground.css';
import { afterEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { DEFAULT_RULES, nestingDialog, nestingOf, parseRules } from '../src/file-nesting.js';

const defaults = parseRules(DEFAULT_RULES).rules;
const nested = (names: string[], rules = defaults) => Object.fromEntries(nestingOf(names, rules));

describe('the nesting rules', () => {
  it('are a line each, a parent’s suffix and its children’s; the first wrong one is given', () => {
    expect(parseRules('.ts: .js, .js.map\n\n .a : .b ')).toEqual({
      rules: [
        { parent: '.ts', children: ['.js', '.js.map'] },
        { parent: '.a', children: ['.b'] },
      ],
    });
    expect(parseRules(DEFAULT_RULES).wrong).toBeUndefined();
    // No children, a wildcard (WebStorm takes none), an empty one, two parents.
    for (const wrong of ['.ts', '*.ts: .js', '.ts: .js,,.map', '.a: .b: .c']) {
      expect(parseRules(`.x: .y\n${wrong}`)).toEqual({
        rules: [{ parent: '.x', children: ['.y'] }],
        wrong,
      });
    }
  });

  it('nest what’s compiled from a file under it, only where it’s in the folder', () => {
    expect(nested(['a.ts', 'a.js', 'a.js.map', 'b.js', 'c.js.map', 'a.md'])).toEqual({
      'a.js': 'a.ts',
      'a.js.map': 'a.ts',
    });
    expect(nested(['x.js', 'x.min.js', 'x.min.js.map'])).toEqual({
      'x.min.js': 'x.js',
      'x.min.js.map': 'x.js',
    });
    // A name that's only a suffix has no name to share.
    expect(nested(['.ts', '.js'])).toEqual({});
  });

  it('nest one level: a child’s own children under its parent; a circle not at all', () => {
    const chain = parseRules('.a: .b\n.b: .c').rules;
    expect(nested(['x.a', 'x.b', 'x.c'], chain)).toEqual({ 'x.b': 'x.a', 'x.c': 'x.a' });
    const circle = parseRules('.a: .b\n.b: .a, .c').rules;
    expect(nested(['x.a', 'x.b', 'x.c'], circle)).toEqual({});
    expect(nested(['x.a'], parseRules('.a: .a').rules)).toEqual({});
  });
});

describe('the File Nesting dialog', () => {
  afterEach(() => {
    document.body.replaceChildren();
  });
  const rules = () => document.querySelector('textarea') as HTMLTextAreaElement;
  const button = (label: string) =>
    [...document.querySelectorAll('button')].find(
      (one) => one.textContent === label,
    ) as HTMLButtonElement;
  const alert = () => document.querySelector('[role="alert"]')?.textContent;

  it('turns nesting off, and changes the rules, not to wrong ones', async () => {
    const result = nestingDialog({ on: true, rules: DEFAULT_RULES });
    expect(rules().value).toBe(DEFAULT_RULES);
    // Room for them all.
    expect(rules().scrollHeight).toBeLessThanOrEqual(rules().clientHeight);
    expect(button('Restore Defaults').disabled).toBe(true);
    await userEvent.fill(rules(), '.a');
    expect([alert(), button('OK').disabled]).toEqual(['Not a rule: .a', true]);
    await userEvent.click(button('Restore Defaults'));
    expect([alert(), rules().value]).toEqual(['', DEFAULT_RULES]);
    await userEvent.fill(rules(), '.a: .b');
    await userEvent.click(document.querySelector('input[type="checkbox"]') as Element);
    expect([rules().disabled, button('Restore Defaults').disabled]).toEqual([true, true]);
    await userEvent.click(button('OK'));
    expect(await result).toEqual({ on: false, rules: '.a: .b' });
  });

  it('changes nothing when cancelled', async () => {
    const result = nestingDialog({ on: false, rules: '' });
    await userEvent.click(button('Cancel'));
    expect(await result).toBeUndefined();
  });
});
