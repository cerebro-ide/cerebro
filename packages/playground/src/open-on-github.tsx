// Open on GitHub, as IntelliJ's GitHub plugin (`GHOpenInBrowserActionGroup`,
// `HostedGitRepositoryReferenceActionGroup`, `HostedGitRepositoryReferenceUtil`,
// `GitRemoteUrlUtil`, `GithubUrlUtil`, read from its source), for each of the repository's remotes
// on github.com: a commit's page, in its menu in the Log, last (`Git.Hosting.Open.In.Browser.Group`);
// a file's, at its last commit and the lines selected, in the editor's and the Project view's Open
// In (`RevealGroup`). Shown only with one; with several, a submenu of them. And a file's copied,
// from Copy Path/Reference (`GHCopyLinkActionGroup`).

import { literal } from '@cerebro-ide/commands';
import type { MenuServices } from '@cerebro-ide/ui-menu';
import { selectedLines } from '@cerebro-ide/ui-editor';
import { openPicker } from '@cerebro-ide/ui-popup';
import { notCommitted } from './changes.js';
import type { TabContext } from './commands.js';
import { target } from './edit.js';
import { active, hostFor } from './environments.js';
import { commitAt, oneCommit } from './git-log.js';
import { browse } from './markdown.js';
import { notificationsOf } from './notifications.js';
import { projectTarget } from './project.js';
import { stateOf } from './repository-state.js';
import { copyText } from './paste-history.js';
import { revisionOf } from './tab-ids.js';

const notifications = notificationsOf('git');

/** IntelliJ's `removeProtocolPrefix`: what follows the user's `@`, else the scheme's `://`. */
function removeProtocolPrefix(url: string): string {
  const at = url.indexOf('@');
  if (at !== -1) return url.slice(at + 1);
  const scheme = url.indexOf('://');
  return scheme === -1 ? url : url.slice(scheme + 3);
}

/**
 * The host a remote's URL names, lower-cased (`getUriFromRemoteUrl`): an scp-like one (`git@host:o/r`)
 * read as `https://host/o/r`. None for a path.
 */
export function remoteHost(remoteUrl: string): string | undefined {
  const fixed = remoteUrl.replace(/\/+$/, '').replace(/\.git$/, '');
  const address = fixed.includes('://')
    ? fixed
    : `https://${removeProtocolPrefix(fixed).replaceAll(':/', '/').replaceAll(':', '/')}`;
  // Java's URI has no host where nothing comes between `//` and the path; the browser's URL skips
  // to the next part for one.
  if (/^[^:]*:\/\/\//.test(address)) return undefined;
  try {
    return new URL(address).hostname.toLowerCase() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * The owner and repository a remote's URL ends with, as `owner/repository`
 * (`getUserAndRepositoryFromRemoteUrl`): its last two parts, with `.git` taken off.
 */
export function repositoryPath(remoteUrl: string): string | undefined {
  const url = removeProtocolPrefix(remoteUrl.replace(/\/$/, '').replace(/\.git$/, ''));
  const last = url.lastIndexOf('/');
  if (last === -1) return undefined;
  const before = url.slice(0, last);
  const separator = Math.max(before.lastIndexOf('/'), before.lastIndexOf(':'));
  if (separator === -1) return undefined;
  const owner = url.slice(separator + 1, last);
  const repository = url.slice(last + 1);
  return owner === '' || repository === '' ? undefined : `${owner}/${repository}`;
}

/**
 * The repositories' pages on github.com the remotes' URLs name, each once, as IntelliJ's known
 * repositories: on github.com only, as Cerebro has no GitHub accounts, which add their servers in
 * IntelliJ, nor its `github.aliases` setting.
 */
export function gitHubRepositories(remoteUrls: readonly string[]): string[] {
  const pages = remoteUrls.flatMap((url) => {
    const path = remoteHost(url) === 'github.com' ? repositoryPath(url) : undefined;
    return path === undefined ? [] : [`https://github.com/${path}`];
  });
  return [...new Set(pages)];
}

/**
 * What a page is for: a commit, or a file (or folder) with the lines selected in its editor, at a
 * commit where it's shown as it was there.
 */
type Reference =
  | { worktree: string; hash: string }
  | { worktree: string; path: string; at?: string; lines?: { first: number; last: number } };

/** The file's page (`GHPathUtil.getWebURI`): each part of its path encoded, its lines from 1. */
export function filePage(
  repository: string,
  hash: string,
  path: string,
  lines?: { first: number; last: number },
): string {
  const page = `${repository}/blob/${hash}/${path.split('/').map(encodeURIComponent).join('/')}`;
  if (!lines) return page;
  const { first, last } = lines;
  return `${page}#L${String(first + 1)}${last === first ? '' : `-L${String(last + 1)}`}`;
}

export interface OpenOnGitHubSetup {
  /** The active editor's tab: its file's path where it's one. */
  activeTab: () => string | undefined;
}

export function setupOpenOnGitHub(
  { commands, menus }: MenuServices,
  setup: OpenOnGitHubSetup,
): void {
  /**
   * What a command's for (`findReferences`): the Log's commit; else the Project view's selected file
   * or folder; else the file of the tab its menu's opened on, or of the active editor, with the
   * lines selected while the keyboard's in it. None for what git hasn't committed, as IntelliJ's
   * leaves out an added or unknown file.
   */
  const reference = (context: unknown): Reference | undefined => {
    const at = commitAt(context);
    // A commit's, when it's the one selected.
    if (at) return oneCommit(at) ? { worktree: at.worktree, hash: at.commit.hash } : undefined;
    const env = active();
    if (!env) return undefined;
    const tab = context as TabContext | undefined;
    const node = projectTarget(tab);
    const file = node === undefined ? (tab?.tab ?? setup.activeTab()) : node?.path;
    const version = file === undefined ? undefined : revisionOf(file);
    if (version) {
      const editor = file === setup.activeTab() ? target() : undefined;
      const lines = editor && selectedLines(editor, version.path);
      return { worktree: env.id, path: version.path, at: version.hash, ...(lines && { lines }) };
    }
    const prefix = `${env.id}/`;
    if (!file?.startsWith(prefix)) return undefined;
    const path = file.slice(prefix.length);
    if (notCommitted(env.id, path)) return undefined;
    const editor = node === undefined && file === setup.activeTab() ? target() : undefined;
    const lines = editor && selectedLines(editor, file);
    return { worktree: env.id, path, ...(lines && { lines }) };
  };
  /** The repository its menu's item names; asked for, of several, from elsewhere (Find Action). */
  type Chosen = { repository?: string } | undefined;
  const repositories = (at: Reference | undefined) =>
    at ? gitHubRepositories(stateOf(at.worktree).remoteUrls ?? []) : [];
  /** Its page on `repository`: a file's at the last commit that changed it (`getCurrentRevision`). */
  const page = async (at: Reference, repository: string) => {
    if ('hash' in at) return `${repository}/commit/${at.hash}`;
    if (at.at !== undefined) return filePage(repository, at.at, at.path, at.lines);
    const hash = await hostFor(at.worktree)
      ?.request('git.lastCommit', { path: at.worktree, file: at.path })
      .catch(() => null);
    if (typeof hash === 'string') return filePage(repository, hash, at.path, at.lines);
    // GitBundle's `open.in.browser.error` and `open.in.browser.getting.revision.error`.
    notifications.notify({
      title: 'Cannot open in browser',
      content: 'Cannot retrieve latest revision for file',
      type: 'error',
    });
    return undefined;
  };
  /**
   * A repository, of several, as IntelliJ's names it (`HostedGitRepositoryReference.getName`): by a
   * commit's page, or the repository's for a file's.
   */
  const nameOf = (at: Reference, repository: string) =>
    'hash' in at ? `${repository}/commit/${at.hash}` : repository;
  /**
   * A command's item in `menu`; with several repositories, a submenu of them, as IntelliJ's
   * (`HostedGitRepositoryReferenceActionGroup`).
   */
  const contribute = (menu: string, command: string, label: string, group: string) => {
    const each = `${menu}/${command}`;
    menus.contribute({
      menu,
      item: (context) =>
        repositories(reference(context)).length > 1
          ? [{ submenu: each, label }]
          : [{ command, label }],
      group,
    });
    menus.contribute({
      menu: each,
      item: (context) => {
        const at = reference(context) as Reference;
        return repositories(at).map((repository) => ({
          command,
          label: literal(nameOf(at, repository)),
          context: { ...(context as object | undefined), repository },
        }));
      },
    });
  };
  /** A command that `handle`s the page, asking which repository's with several. */
  const hosted = (id: string, label: string, asking: string, handle: (page: string) => unknown) => {
    commands.register({
      id,
      label,
      visible: (context) => repositories(reference(context)).length > 0,
      run: async (context) => {
        const at = reference(context) as Reference;
        const all = repositories(at);
        // Nothing to do (`actionPerformed` without a reference): none without what it's for.
        if (all.length === 0) return;
        const repository =
          (context as Chosen)?.repository ??
          (all.length === 1
            ? all[0]
            : (
                await openPicker({
                  label: asking,
                  position: 'top',
                  items: () =>
                    all.map((repository) => ({ label: nameOf(at, repository), repository })),
                }).result
              )?.repository);
        const address = repository === undefined ? undefined : await page(at, repository);
        if (address !== undefined) await handle(address);
      },
    });
  };
  // Their texts in Find Action (GithubBundle's `group.Github.Open.In.Browser.GoToAction.text` and
  // `group.GitHub.Copy.Link.text`). Copying is `GHCopyLinkActionGroup`'s.
  hosted('github.openInBrowser', 'Open on GitHub', 'View in browser', browse);
  hosted('github.copyLink', 'Copy Link to GitHub Repository', 'GitHub Repository URL', (page) =>
    copyText(page),
  );
  // In a commit's menu, its text there (GithubBundle's `open.on.github.action`), in a group of its
  // own, last.
  contribute('log/commit', 'github.openInBrowser', 'View in browser', 'zz-hosting');
  // Last in Open In (`RevealGroup`), its text there (`EditorTabPopup`'s, "View in Browser"). The
  // editor's Open In comes before its Local History and Git (`SplitRevealGroup`, before
  // `VersionControlsGroup`).
  for (const menu of ['project/node/openIn', 'editor/content/openIn']) {
    contribute(menu, 'github.openInBrowser', 'View in Browser', 'z-hosting');
  }
  menus.contribute({
    menu: 'editor/content',
    item: { submenu: 'editor/content/openIn', label: 'Open In' },
    group: 'g-reveal',
  });
  // Last in Copy Path/Reference (`CopyFileReference`, after Path from Content Root), its text there
  // (`CopyReferencePopup`'s).
  contribute('editor/tab/copyPath', 'github.copyLink', 'GitHub Repository URL', 'b');
}
