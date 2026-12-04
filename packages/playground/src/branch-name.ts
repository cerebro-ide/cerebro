// A new branch's name, checked as IntelliJ checks it: the New Branch dialog's, and Unstash's As
// new branch.

/**
 * Why a name can't be a new branch's, as IntelliJ's `GitBranchValidator.validateName`, in its
 * words: reserved, not one git takes, or taken by a local or remote branch.
 */
export function branchNameError(
  text: string,
  local: readonly string[],
  remote: readonly string[],
): string | undefined {
  if (text === 'HEAD') return 'HEAD is a reserved keyword';
  if (invalidName(text)) return `Branch name ${text} is not valid`;
  if (remote.includes(text)) {
    return `Branch name ${text} conflicts with remote branch with the same name`;
  }
  if (local.includes(text)) return `Branch name ${text} already exists`;
  return undefined;
}

/** Whether a name can't be a branch's, by `git check-ref-format --branch`'s rules. */
function invalidName(name: string): boolean {
  return (
    // Control characters are what's outside space to tilde and beyond ASCII.
    /[^ -~\u0080-\uffff]|[\s~^:?*[\\]|\.\.|@\{|\/\/|^[-/.]|\/\.|[/.]$|^@$/.test(name) ||
    name.split('/').some((part) => part.endsWith('.lock'))
  );
}
