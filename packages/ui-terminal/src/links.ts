// What may be a link in a terminal's text: a web address, or a file's path with the line and column
// tools print after it (`a.ts:12:5`, TypeScript's `a.ts(12,5)`), or what has a slash in it, as a
// folder's path (`packages/app`). Whether anything is there is for the app to say.

const LINK =
  /https?:\/\/[^\s"'`<>\u2500-\u259f]+|(?:file:\/\/)?(?:[a-z]:(?=[\\/]))?(?:[\w@~+\-./\\[\]]*[\w\])-]\.\w+(?![\w\\/])|[\w@~+\-./\\[\]]*[\\/][\w@~+\-./\\[\]]*)(?::\d+(?::\d+)?|\(\d+,\d+\))?/gi;

/** A web address without the sentence's punctuation after it, or a bracket opened before it. */
function trimmed(link: string): string {
  // A folder's `.` ending a sentence, not the one of `..`.
  if (!/^https?:/i.test(link)) return link.replace(/(?<=[^.])\.$/, '');
  const bare = link.replace(/[.,;:!?]+$/, '');
  return /[)\]]$/.test(bare) && !/[([]/.test(bare) ? trimmed(bare.slice(0, -1)) : bare;
}

/** What may be a link in a text, and where it starts and ends in it. */
export interface TextLink {
  text: string;
  start: number;
  end: number;
}

/** What may be links in a text, in order. */
export function linksIn(text: string): TextLink[] {
  return [...text.matchAll(LINK)].map((found) => {
    const link = trimmed(found[0]);
    return { text: link, start: found.index, end: found.index + link.length };
  });
}

/** What may be a link at an index of a text. */
export function linkAt(text: string, index: number): TextLink | undefined {
  return linksIn(text).find(({ start, end }) => index >= start && index < end);
}
