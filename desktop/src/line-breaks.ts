// A file's line breaks in the editor (Editor.tsx). CodeMirror keeps lines, not breaks: it reads \r\n, \r and \n
// alike and gives its text back with \n. A file written on Windows (\r\n) would then differ from what the editor
// gives back without a key pressed, show as changed, and be saved with other line breaks. So the editor says what
// it holds with the file's own breaks, and a text it is handed counts as new only when its lines are.
import type { Text } from "@codemirror/state";

/**
 * The line break a text uses: \r\n where every break in it is one, \n where they are anything else (a text with
 * several kinds is saved with \n once it is edited), undefined where it has none and so says nothing.
 */
export function lineBreakOf(text: string): "\r\n" | "\n" | undefined {
	if (!/[\r\n]/.test(text)) return undefined;
	return /\r\n/.test(text) && !/\r(?!\n)|(?<!\r)\n/.test(text) ? "\r\n" : "\n";
}

/** What the editor holds, with the given line break between its lines. */
export const textWith = (doc: Text, lineBreak: string): string => doc.sliceString(0, doc.length, lineBreak);
