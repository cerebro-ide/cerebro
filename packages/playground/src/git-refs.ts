// Git's refs as IntelliJ lists them: a branch's name, its order for names, and the empty tree.

/** A branch's name as IntelliJ's lists show it: `main`, `origin/main`; none for `origin/HEAD`. */
export const branchName = (ref: string): string | undefined =>
  ref.startsWith('refs/heads/')
    ? ref.slice('refs/heads/'.length)
    : ref.startsWith('refs/remotes/') && !ref.endsWith('/HEAD')
      ? ref.slice('refs/remotes/'.length)
      : undefined;

/** IntelliJ's order for branch names (`NaturalComparator`). */
export const natural = new Intl.Collator(undefined, { numeric: true }).compare;

/** Git's empty tree: what a commit with no parent is compared with (the host's EMPTY_TREE). */
export const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
