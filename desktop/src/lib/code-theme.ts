/**
 * Shiki theme wired to pine's CSS color variables (`--code-*` for syntax scopes and `--term-*`
 * for ANSI output). Shared by markdown code blocks (`markdown.tsx`) and `Printed` / `useHighlightedCode`
 * (`lib/highlighter.tsx`), so code, diffs, and command output all follow the active theme in lockstep
 * with CodeMirror (`Editor.tsx`) and xterm.js (`Terminal.tsx`).
 */
const v = (name: string) => `var(--code-${name})`;
const term = (index: number) => `var(--term-${index})`;

export const PINE_CODE_THEME = {
	name: "pine-code",
	type: "dark" as const,
	fg: v("text"),
	bg: "transparent",
	colors: {
		"editor.foreground": v("text"),
		"editor.background": "transparent",
		"terminal.foreground": "var(--term-fg)",
		"terminal.ansiBlack": term(0),
		"terminal.ansiRed": term(1),
		"terminal.ansiGreen": term(2),
		"terminal.ansiYellow": term(3),
		"terminal.ansiBlue": term(4),
		"terminal.ansiMagenta": term(5),
		"terminal.ansiCyan": term(6),
		"terminal.ansiWhite": term(7),
		"terminal.ansiBrightBlack": term(8),
		"terminal.ansiBrightRed": term(9),
		"terminal.ansiBrightGreen": term(10),
		"terminal.ansiBrightYellow": term(11),
		"terminal.ansiBrightBlue": term(12),
		"terminal.ansiBrightMagenta": term(13),
		"terminal.ansiBrightCyan": term(14),
		"terminal.ansiBrightWhite": term(15),
	},
	settings: [
		{ settings: { foreground: v("text") } },
		{ scope: ["comment", "punctuation.definition.comment"], settings: { foreground: v("comment"), fontStyle: "italic" } },
		{ scope: ["meta.decorator", "meta.preprocessor"], settings: { foreground: v("meta") } },
		{ scope: ["keyword", "storage"], settings: { foreground: v("keyword") } },
		{ scope: ["storage.type"], settings: { foreground: v("definition") } },
		{ scope: ["keyword.control"], settings: { foreground: v("control") } },
		{ scope: ["storage.modifier", "keyword.operator.new", "keyword.operator.expression", "variable.language.this", "variable.language.self"], settings: { foreground: v("modifier") } },
		{ scope: ["string", "punctuation.definition.string"], settings: { foreground: v("string") } },
		{ scope: ["string.regexp", "constant.character.escape"], settings: { foreground: v("regexp") } },
		{ scope: ["constant.numeric", "constant.language.boolean", "constant.other", "markup.underline.link"], settings: { foreground: v("literal") } },
		{ scope: ["constant.language.null", "constant.language.undefined", "constant.language.nil"], settings: { foreground: v("null") } },
		{ scope: ["variable", "variable.other.property", "meta.object-literal.key", "support.type.property-name"], settings: { foreground: v("name") } },
		{ scope: ["entity.other.attribute-name"], settings: { foreground: v("attribute") } },
		{ scope: ["entity.name.function", "support.function", "meta.function-call entity.name.function"], settings: { foreground: v("call") } },
		{ scope: ["meta.definition.function entity.name.function", "meta.function entity.name.function", "entity.name.class", "entity.name.type.class"], settings: { foreground: v("function") } },
		{ scope: ["entity.name.type", "support.type", "support.class"], settings: { foreground: v("type") } },
		{ scope: ["entity.name.namespace", "entity.name.module"], settings: { foreground: v("namespace") } },
		{ scope: ["entity.name.tag"], settings: { foreground: v("tag") } },
		{ scope: ["markup.heading", "entity.name.section"], settings: { foreground: v("heading"), fontStyle: "bold" } },
		{ scope: ["markup.italic", "markup.bold"], settings: { foreground: v("emphasis") } },
		{ scope: ["markup.inserted"], settings: { foreground: v("inserted") } },
		{ scope: ["markup.deleted"], settings: { foreground: v("deleted") } },
		{ scope: ["punctuation"], settings: { foreground: v("punctuation") } },
		{ scope: ["keyword.operator"], settings: { foreground: v("operator") } },
	],
};
