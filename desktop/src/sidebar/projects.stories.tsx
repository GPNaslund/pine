import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor } from "storybook/test";
import { SidebarProvider } from "@/components/ui/sidebar";
import type { AgentInfo, Conversation, GitBrief } from "../api.ts";
import { type Entry, folderView, freshLensViews } from "../lenses.ts";
import { store, useModel } from "../model.ts";
import { FolderSections } from "./projects.tsx";

const AGENTS: AgentInfo[] = [
	{ id: "dev", main: true, description: "", workspace: "/home/agents/dev", model: "claude-sonnet", mode: "auto", thinking: "medium", delegates: [] },
];
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const said = (session: string, ago: number, more: Partial<Conversation> = {}): Conversation => ({ session, tasks: 4, last: Date.now() - ago, pinned: false, open: false, ...more });

const PINE = "/home/me/code/pine";
const COVRFLOW = "/home/me/Sites/covrflow";
const LONG = "/home/me/code/very-long-monorepo-workspace-name";
const NOTES = "/home/me/Documents/notes";

const ENTRIES: Entry[] = [
	{ agent: "dev", c: said("Fix auth token refresh", 4 * MINUTE, { folder: PINE, repo: true, worktree: { branch: "pine/auth-refresh", base: "next", path: `${PINE}/.pine/worktrees/auth-refresh`, repo: PINE } }) },
	{ agent: "dev", c: said("Sidebar git chips refactor", 2 * HOUR, { folder: PINE, repo: true, worktree: { branch: "pine/git-chips", base: "next", path: `${PINE}/.pine/worktrees/git-chips`, repo: PINE } }) },
	{ agent: "dev", c: said("Release checklist", 12 * HOUR, { folder: PINE, repo: true }) },
	{ agent: "dev", c: said("Storybook layout polish", 18 * MINUTE, { folder: COVRFLOW, repo: true, worktree: { branch: "pine/sb-polish", base: "main", path: `${COVRFLOW}/.pine/worktrees/sb-polish`, repo: COVRFLOW } }) },
	{ agent: "dev", c: said("OAuth PKCE rotation", 35 * MINUTE, { folder: LONG, repo: true }) },
	{ agent: "dev", c: said("Architecture notes", 3 * HOUR, { folder: NOTES }) },
];

const FOLDERS: [string, GitBrief][] = [
	[PINE, { branch: "next", base: "origin/next", ahead: 0, behind: 0, dirty: 0 }],
	[COVRFLOW, { branch: "main", base: "origin/main", ahead: 0, behind: 71, dirty: 3, added: 48, removed: 12 }],
	[LONG, { branch: "feat/oauth2-pkce-refresh-token-rotation", base: "origin/main", ahead: 2, behind: 0, dirty: 0 }],
];

const WORKTREES: [string, GitBrief][] = [
	["dev:Fix auth token refresh", { branch: "pine/auth-refresh", base: "next", ahead: 1, behind: 0, dirty: 2, added: 48, removed: 12 }],
	["dev:Sidebar git chips refactor", { branch: "pine/git-chips", base: "next", ahead: 0, behind: 0, dirty: 0, merged: true }],
	["dev:Storybook layout polish", { branch: "pine/sb-polish", base: "main", ahead: 3, behind: 0, dirty: 0, added: 184, removed: 42 }],
];

function Projects({ width = 320 }: { width?: number }) {
	useModel(store);
	const view = folderView(ENTRIES, { filters: [], standing: () => undefined, pins: store.lensPins });
	return (
		<SidebarProvider className="min-h-0 flex-col" style={{ width }}>
			<FolderSections view={view} />
		</SidebarProvider>
	);
}

const meta = {
	title: "Sidebar/Projects",
	component: Projects,
	parameters: { layout: "centered" },
	beforeEach: () => {
		const { agents, titled, scope, lens, lensViews, folded, lensPins, gitFolders, gitWorktrees } = store;
		store.agents = AGENTS;
		store.titled = true;
		store.scope = ["dev"];
		store.lens = "all";
		store.lensViews = { ...freshLensViews(), all: { group: "folder", filters: [] } };
		store.folded = new Set();
		store.lensPins = new Set();
		store.gitFolders = new Map(FOLDERS);
		store.gitWorktrees = new Map(WORKTREES);
		return () => void Object.assign(store, { agents, titled, scope, lens, lensViews, folded, lensPins, gitFolders, gitWorktrees });
	},
} satisfies Meta<typeof Projects>;
export default meta;
type Story = StoryObj<typeof meta>;

/** Standard 320px sidebar: unified calm folder chips (`branch + sync + dirty dot`) and worktree rows with total branch diff vs base. */
export const Standard: Story = {
	args: { width: 320 },
	play: async ({ canvasElement }) => {
		await waitFor(() => expect(canvasElement.querySelectorAll("[data-slot=project-branch]")).toHaveLength(3));
		const covrflow = canvasElement.querySelector(`[data-folder="${CSS.escape(COVRFLOW)}"] [data-slot=project-branch]`)!;
		await expect(covrflow.textContent).toContain("main");
		await expect(covrflow.textContent).toContain("↓71");
		await expect(covrflow.textContent).not.toContain("+48");
		await expect(covrflow.querySelector("[data-slot=git-dirty]")).not.toBeNull();
		// Clean ahead worktree still shows total diff vs base without a dirty dot.
		const polishRow = canvasElement.querySelector(`[data-session="Storybook layout polish"] [data-slot=row-git]`)!;
		await expect(polishRow.textContent).toContain("↑3");
		await expect(polishRow.textContent).toContain("+184");
		await expect(polishRow.textContent).toContain("−42");
		await expect(polishRow.querySelector("[data-slot=git-dirty]")).toBeNull();
	},
};

/** Mid-width 220px sidebar: worktree diff (`+−`) sheds first while sync (`↑↓`) and folder branch stay legible. */
export const Compact: Story = {
	args: { width: 220 },
	play: async ({ canvasElement }) => {
		await waitFor(() => expect(canvasElement.querySelectorAll("[data-slot=project-branch]")).toHaveLength(3));
		const diff = canvasElement.querySelector(`[data-session="Fix auth token refresh"] [data-slot=git-diff]`)!;
		await expect(getComputedStyle(diff).display).toBe("none");
		const sync = canvasElement.querySelector(`[data-session="Fix auth token refresh"] [data-slot=git-sync]`)!;
		await expect(getComputedStyle(sync).display).not.toBe("none");
	},
};

/** Minimum 180px sidebar (`SIDE_MIN`): folder chips collapse cleanly to `[⎇ ●]` without 1-char truncation, and row git counters hide so titles stay readable. */
export const MinimumWidth: Story = {
	args: { width: 180 },
	play: async ({ canvasElement }) => {
		await waitFor(() => expect(canvasElement.querySelectorAll("[data-slot=project-branch]")).toHaveLength(3));
		const branchText = canvasElement.querySelector(`[data-folder="${CSS.escape(COVRFLOW)}"] [data-slot=git-branch]`)!;
		await expect(getComputedStyle(branchText).display).toBe("none");
		const dirtyDot = canvasElement.querySelector(`[data-folder="${CSS.escape(COVRFLOW)}"] [data-slot=git-dirty]`)!;
		await expect(getComputedStyle(dirtyDot).display).not.toBe("none");
		const rowGit = canvasElement.querySelector(`[data-session="Fix auth token refresh"] [data-slot=row-git]`)!;
		await expect(getComputedStyle(rowGit).display).toBe("none");
	},
};
