// The settings, and Settings' pages, among Find Action's results, as WebStorm's (from memory, a
// claim): after the actions, once something's typed. One that's on or off says which, and is turned
// by choosing it, the list staying; any other opens Settings at it.

import type { PageSpec, Settings, SettingSpec } from '@cerebro-ide/settings';
import { icon } from './icons.js';
import type { Result } from './search-everywhere.js';
import { change } from './settings.js';

/** Where Settings opens: a page, and a setting on it. */
export interface SettingPlace {
  page: string;
  setting?: string;
}

/**
 * The settings and pages whose title, with its pages' titles, has every word of `query`. Each word as
 * it is, as in Settings' own search: a title is a sentence, in which most letters are found in order.
 */
export function findSettings(
  settings: Settings,
  query: string,
  open: (at: SettingPlace) => void,
): Result[] {
  const { registry } = settings;
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  /** A page's title after those it's under. */
  const pathOf = ({ title, parent }: PageSpec): string => {
    const above = parent === undefined ? undefined : registry.pages.get(parent);
    return above ? `${pathOf(above)} | ${title}` : title;
  };
  const has = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  const services = () => icon('services');
  const pages = [...registry.pages.values()]
    .filter((page) => has(page.title))
    .map((page): Result => {
      const path = pathOf(page);
      return {
        label: page.title,
        detail: path === page.title ? 'Settings' : `Settings | ${path}`,
        icon: services,
        run: () => {
          open({ page: page.id });
        },
      };
    });
  /** One that finishes another's row ("seconds") is found by that one. */
  const listed = (spec: SettingSpec) => spec.beside === undefined || spec.type === 'boolean';
  const found = [...registry.settings.values()].filter(listed).flatMap((spec): Result[] => {
    const page = registry.pages.get(spec.page);
    const path = page ? pathOf(page) : '';
    if (!has(`${path} ${spec.title}`)) return [];
    const result: Result = {
      label: spec.title,
      detail: path,
      icon: services,
      run: () => {
        open({ page: spec.page, setting: spec.id });
      },
    };
    if (spec.type !== 'boolean') return [result];
    const on = settings.get(spec.id) as boolean;
    return [
      {
        ...result,
        shortcut: on ? 'On' : 'Off',
        icon: () => (on ? icon('check') : null),
        option: {
          checked: on,
          run: () => {
            change(settings, spec.id, !on);
          },
        },
      },
    ];
  });
  return [...pages, ...found];
}
