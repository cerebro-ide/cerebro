// Files named by their address's path: `/` between folders, on Windows too, where a drive comes
// first (`/c:/a.css`).

import { stat } from 'node:fs/promises';
import { URI } from 'vscode-uri';

/** An address's path, the same however a client writes it (a Windows drive's case and colon). */
export const pathOf = (uri: string): string => URI.parse(URI.parse(uri).toString()).path;

export const uriOf = (path: string): URI => URI.from({ scheme: 'file', path });

const statOf = (path: string) => stat(uriOf(path).fsPath).catch(() => undefined);

export const isFile = async (path: string): Promise<boolean> =>
  (await statOf(path))?.isFile() === true;

export const isThere = async (path: string): Promise<boolean> => (await statOf(path)) !== undefined;
