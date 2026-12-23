// What may be a link in a terminal's text: a web address, or a file's path with the line and column
// tools print after it (`a.ts:12:5`, TypeScript's `a.ts(12,5)`). Whether a path is a file is for the
// app to say.

const LINK =
  /https?:\/\/[^\s"'`<>\u2500-\u259f]+|(?:file:\/\/)?(?:[a-z]:(?=[\\/]))?[\w@~+\-./\\[\]]*[\w\])-]\.\w+(?::\d+(?::\d+)?|\(\d+,\d+\))?/gi;

/** A web address without the sentence's punctuation after it, or a bracket opened before it. */
function trimmed(link: string): string {
  if (!/^https?:/i.test(link)) return link;
  const bare = link.replace(/[.,;:!?]+$/, '');
  return /[)\]]$/.test(bare) && !/[([]/.test(bare) ? trimmed(bare.slice(0, -1)) : bare;
}

/** What may be a link at an index of a text, and where it starts and ends in it. */
export function linkAt(
  text: string,
  index: number,
): { text: string; start: number; end: number } | undefined {
  for (const found of text.matchAll(LINK)) {
    const link = trimmed(found[0]);
    const end = found.index + link.length;
    if (index >= found.index && index < end) return { text: link, start: found.index, end };
  }
  return undefined;
}
