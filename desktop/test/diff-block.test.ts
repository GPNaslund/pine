import assert from "node:assert/strict";
import { test } from "node:test";
import { PINE_CODE_THEME } from "../src/lib/code-theme.ts";
import { parseDiffLines } from "../src/lib/diff-lines.ts";

test("parseDiffLines classifies file headers, metadata, hunks, changes, and context without misclassifying ++/-- code lines", () => {
	const diff = [
		"diff --git a/src/counter.ts b/src/counter.ts",
		"index 11111111..22222222 100644",
		"--- a/src/counter.ts",
		"+++ b/src/counter.ts",
		"@@ -1,4 +1,5 @@ export function tick() {",
		" let n = 0;",
		"---n;",
		"+++n;",
		"-return n;",
		"+return Math.max(0, n);",
		"\\ No newline at end of file",
		"",
	].join("\n");

	assert.deepEqual(parseDiffLines(diff), [
		{ kind: "file", text: "diff --git a/src/counter.ts b/src/counter.ts" },
		{ kind: "meta", text: "index 11111111..22222222 100644" },
		{ kind: "file", text: "--- a/src/counter.ts" },
		{ kind: "file", text: "+++ b/src/counter.ts" },
		{ kind: "hunk", text: "@@ -1,4 +1,5 @@ export function tick() {" },
		{ kind: "context", text: "let n = 0;" },
		{ kind: "removed", text: "--n;" },
		{ kind: "added", text: "++n;" },
		{ kind: "removed", text: "return n;" },
		{ kind: "added", text: "return Math.max(0, n);" },
		{ kind: "meta", text: "\\ No newline at end of file" },
	]);
});

test("PINE_CODE_THEME maps all 16 ANSI colors and syntax scopes to pine CSS variables", () => {
	const ansiKeys = Object.keys(PINE_CODE_THEME.colors).filter((k) => k.startsWith("terminal.ansi"));
	assert.equal(ansiKeys.length, 16);
	for (const key of ansiKeys) {
		assert.match(PINE_CODE_THEME.colors[key as keyof typeof PINE_CODE_THEME.colors], /^var\(--term-\d+\)$/, key);
	}
	assert.equal(PINE_CODE_THEME.fg, "var(--code-text)");
});
