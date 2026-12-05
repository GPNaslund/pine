export type DiffLineKind = "file" | "meta" | "hunk" | "added" | "removed" | "context";

export interface DiffLine {
	kind: DiffLineKind;
	text: string;
}

// Unified diff headers carry a trailing space (`--- a/...`, `+++ b/...`), so code lines that
// happen to add `++x` or remove `--x` (`+++x` / `---x`) still classify as added/removed lines.
const FILE_PREFIXES = ["diff ", "--- ", "+++ "];
const META_PREFIXES = [
	"index ",
	"new file mode",
	"deleted file mode",
	"old mode",
	"new mode",
	"similarity index",
	"dissimilarity index",
	"rename from ",
	"rename to ",
	"copy from ",
	"copy to ",
	"Binary files ",
	"\\ ",
];

/** Splits a unified diff into classified lines with leading diff markers stripped on changes/context. */
export function parseDiffLines(text: string): DiffLine[] {
	return text
		.replace(/\r?\n$/, "")
		.split(/\r?\n/)
		.map((line): DiffLine => {
			if (line.startsWith("@@")) return { kind: "hunk", text: line };
			if (FILE_PREFIXES.some((p) => line.startsWith(p))) return { kind: "file", text: line };
			if (META_PREFIXES.some((p) => line.startsWith(p))) return { kind: "meta", text: line };
			if (line.startsWith("+")) return { kind: "added", text: line.slice(1) };
			if (line.startsWith("-")) return { kind: "removed", text: line.slice(1) };
			return { kind: "context", text: line.startsWith(" ") ? line.slice(1) : line };
		});
}
