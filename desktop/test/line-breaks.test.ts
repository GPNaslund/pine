// A file's line breaks in the page's editor (src/line-breaks.ts, src/Editor.tsx), on CodeMirror's own state, which
// needs no window. A file written on Windows has \r\n: opened, it is no change, and what is typed keeps \r\n.
import assert from "node:assert/strict";
import { test } from "node:test";
import { EditorState } from "@codemirror/state";
import { lineBreakOf, textWith } from "../src/line-breaks.ts";

test("a file with \\r\\n line breaks is unchanged when it is opened, and keeps them when it is edited", () => {
	const file = "# Tools\r\n\r\nUse ripgrep.\r\n";
	const state = EditorState.create({ doc: file });
	// What the editor checks before it puts a text in: the same lines are the same text, so opening it is no edit.
	assert.equal(state.doc.eq(state.toText(file)), true);
	const lineBreak = lineBreakOf(file)!;
	assert.equal(textWith(state.doc, lineBreak), file, "what the editor gives back is the file, byte for byte");
	const typed = state.update({ changes: { from: state.doc.line(3).to, insert: "\nAnd fd." } }).state;
	assert.equal(textWith(typed.doc, lineBreak), "# Tools\r\n\r\nUse ripgrep.\r\nAnd fd.\r\n");
	// Another text is still one: a file an agent changed meanwhile is put into the editor.
	assert.equal(state.doc.eq(state.toText("# Tools\r\n\r\nUse fd.\r\n")), false);
});

test("a file's line break is the one all its breaks are: \\r\\n, else \\n, and none where it has no break", () => {
	assert.equal(lineBreakOf("a\nb\n"), "\n");
	assert.equal(lineBreakOf("a\r\nb\r\n"), "\r\n");
	assert.equal(lineBreakOf("a\r\nb\n"), "\n", "several kinds are saved with \\n once the file is edited");
	assert.equal(lineBreakOf("a\rb"), "\n");
	assert.equal(lineBreakOf("one line"), undefined);
	assert.equal(lineBreakOf(""), undefined);
});
