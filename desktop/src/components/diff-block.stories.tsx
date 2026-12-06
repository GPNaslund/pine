import type { Meta, StoryObj } from "@storybook/react-vite";
import { DiffBlock } from "./diff-block.tsx";

const sample = [
	"diff --git a/src/util.ts b/src/util.ts",
	"index f1718749..92e4f246 100644",
	"--- a/src/util.ts",
	"+++ b/src/util.ts",
	"@@ -4,7 +4,12 @@ import fs from \"node:fs\";",
	" import os from \"node:os\";",
	" import path from \"node:path\";",
	" ",
	"-export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));",
	"+export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));",
	"+",
	"+/** Clamp a number to the inclusive `[min, max]` range. */",
	"+export function clamp(value: number, min: number, max: number): number {",
	"+\treturn Math.min(max, Math.max(min, value));",
	"+}",
	" ",
	" export function expandHome(p: string): string {",
	"\\ No newline at end of file",
].join("\n");

// Unified diff block shared by the Changes panel (floating copy button) and markdown answers (header with title).
const meta = {
	title: "Components/DiffBlock",
	component: DiffBlock,
	args: { text: sample },
	parameters: { layout: "padded" },
} satisfies Meta<typeof DiffBlock>;
export default meta;
type Story = StoryObj<typeof meta>;

/** As drawn in the Changes panel: floating copy button on hover/focus, no header. */
export const ChangesPanel: Story = {};

/** As drawn in a chat markdown ```diff block: header with language and copy button. */
export const MarkdownDiff: Story = { args: { language: "diff" } };

/** As drawn in a chat markdown block with a file title: ```diff title="src/util.ts". */
export const WithFileTitle: Story = { args: { language: "diff", file: "src/util.ts" } };
