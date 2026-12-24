// A diff of two texts typed or pasted, as IntelliJ's Open Blank Diff Window: in a tab, so the second
// text can be copied from another one. Both sides are edited; nothing is saved, so one reopened in
// another run is blank.

import type { MenuServices } from '@cerebro-ide/ui-menu';
import { DiffViewer } from './diff-viewer.js';
import { settingsFor } from './settings.js';
import { editorFontSize } from './viewing.js';

/** Each blank diff's two texts, by its tab: a tab's content is made again as it moves. */
const texts = new Map<string, { original: string; text: string }>();

export function BlankDiff(props: { services: MenuServices; id: string; worktree: string }): Node {
  const settings = settingsFor(props.worktree);
  const sides = texts.get(props.id) ?? { original: '', text: '' };
  texts.set(props.id, sides);
  return (
    <div class="playground-code">
      <DiffViewer
        services={props.services}
        worktree={props.worktree}
        path=""
        {...sides}
        onEditOriginal={(text) => {
          sides.original = text;
        }}
        onEdit={(text) => {
          sides.text = text;
        }}
        fontSize={() => editorFontSize(settings)}
        tabSize={() => settings.get('editor.tabSize') as number}
        focus
      />
    </div>
  );
}
