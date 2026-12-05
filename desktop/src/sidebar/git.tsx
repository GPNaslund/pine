import { GitBranchIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "cn";
import type { GitBrief } from "../api.ts";
import { count, plural } from "../text.ts";

/**
 * Deterministic `@container/row` shedding order shared by folder chips and worktree rows
 * (Phase 2 stack/PR slots insert between these tiers without restructuring the row):
 *   1. diff (`+added −removed`) sheds below 232px row (~248px sidebar)
 *   2. sync (`↑ahead ↓behind`)  sheds below 200px row (~216px sidebar)
 *   3. branch label / row-git   sheds below 190px row (~206px sidebar; SIDE_MIN is 180px)
 */
const SHOW_DIFF = "hidden @[232px]/row:inline-flex";
const SHOW_SYNC = "hidden @[200px]/row:inline-flex";
const SHOW_BRANCH = "hidden @[190px]/row:inline";
const SHOW_ROW_GIT = "hidden @[190px]/row:inline-flex";

/** Whether a worktree row has inline git status worth showing beside its title. */
export function hasGitCounts(git: GitBrief | undefined): boolean {
	return Boolean(git && !git.gone && (git.merged || git.ahead > 0 || git.behind > 0 || git.dirty > 0 || (git.added ?? 0) > 0 || (git.removed ?? 0) > 0));
}

/** Plain-language summary of git state for a folder's or worktree's tooltip (never truncated). */
export function gitTitle(git: GitBrief, kind: "folder" | "worktree"): string {
	if (git.gone) return "worktree folder missing";
	const parts: string[] = [];
	if (kind === "folder" && git.branch) parts.push(`branch ${git.branch}`);
	if (kind === "worktree" && git.merged && !git.dirty) {
		parts.push(git.base ? `merged into ${git.base}` : "merged");
		return parts.join(" · ");
	}
	const cmp = git.base ? (kind === "worktree" ? ` vs ${git.base}` : ` of ${git.base}`) : "";
	if (git.ahead > 0 && git.behind > 0) parts.push(`${git.ahead} ahead, ${git.behind} behind${cmp}`);
	else if (git.ahead > 0) parts.push(`${git.ahead} ahead${cmp}`);
	else if (git.behind > 0) parts.push(`${git.behind} behind${cmp}`);
	const diff = [git.added ? `+${git.added}` : "", git.removed ? `−${git.removed}` : ""].filter(Boolean).join(" ");
	if (kind === "worktree" && git.ahead > 0) {
		if (diff) parts.push(diff);
		if (git.dirty > 0) parts.push(plural(git.dirty, "uncommitted change"));
	} else if (git.dirty > 0) {
		parts.push(diff ? `${plural(git.dirty, "uncommitted change")} (${diff})` : plural(git.dirty, "uncommitted change"));
	} else if (diff) {
		parts.push(diff);
	}
	return parts.join(" · ");
}

/**
 * Calm unified git chip for a folder header (`ProjectLine`): checked-out branch, upstream sync (`↑↓`),
 * and a quiet dirty dot (`•`). Sheds sync then branch name via `@container/row` so narrow sidebars
 * fold cleanly to `[⎇ ●]` without 1–2 character truncation.
 */
export function FolderGitChip({ git, className }: { git: GitBrief; className?: string }) {
	if (!git.branch) return null;
	const hasSync = git.ahead > 0 || git.behind > 0;
	const collapsedSyncTone = !git.dirty && hasSync ? (git.behind > 0 ? "bg-warn" : "bg-add") : undefined;
	return (
		<Badge variant="secondary" data-slot="project-branch" className={cn("min-w-0 max-w-44 shrink", className)}>
			<GitBranchIcon data-icon="inline-start" />
			<span data-slot="git-branch" className={cn(SHOW_BRANCH, "truncate font-mono")}>{git.branch}</span>
			{hasSync ? (
				<span data-slot="git-sync" className={cn(SHOW_SYNC, "shrink-0 items-center gap-1 font-mono tabular-nums")}>
					{git.ahead > 0 ? <span className="text-add">↑{count(git.ahead)}</span> : null}
					{git.behind > 0 ? <span className="text-warn">↓{count(git.behind)}</span> : null}
				</span>
			) : null}
			{git.dirty > 0 ? (
				<span data-slot="git-dirty" className="size-1.5 shrink-0 rounded-full bg-warn" aria-label={plural(git.dirty, "uncommitted change")} />
			) : collapsedSyncTone ? (
				<span data-slot="git-sync-dot" className={cn("size-1.5 shrink-0 rounded-full @[200px]/row:hidden", collapsedSyncTone)} />
			) : null}
		</Badge>
	);
}

/**
 * Compact single-line git counters for a worktree conversation row (ahead/behind, total +added/−removed
 * vs base, dirty dot, or merged badge). Sheds diff then sync via `@container/row` so titles stay readable
 * down to SIDE_MIN.
 */
export function GitCounts({ git, className }: { git: GitBrief; className?: string }) {
	if (git.gone) return null;
	if (git.merged && !git.dirty) {
		return (
			<Badge variant="secondary" data-slot="row-git" className={cn(SHOW_ROW_GIT, className)}>
				<span className="text-add">merged</span>
			</Badge>
		);
	}
	const added = git.added ?? 0;
	const removed = git.removed ?? 0;
	const hasDiff = added > 0 || removed > 0;
	const hasSync = git.ahead > 0 || git.behind > 0;
	if (!hasSync && !git.dirty && !hasDiff) return null;
	return (
		<span data-slot="row-git" className={cn(SHOW_ROW_GIT, "shrink-0 items-center gap-1 font-mono text-xs tabular-nums", className)}>
			{hasSync ? (
				<span data-slot="git-sync" className={cn(SHOW_SYNC, "items-center gap-1")}>
					{git.ahead > 0 ? <span className="text-add">↑{count(git.ahead)}</span> : null}
					{git.behind > 0 ? <span className="text-warn">↓{count(git.behind)}</span> : null}
				</span>
			) : null}
			{hasDiff ? (
				<span data-slot="git-diff" className={cn(SHOW_DIFF, "items-center gap-1")}>
					{added > 0 ? <span className="text-add">+{count(added)}</span> : null}
					{removed > 0 ? <span className="text-del">−{count(removed)}</span> : null}
				</span>
			) : null}
			{git.dirty > 0 ? (
				!hasDiff ? (
					<span data-slot="git-dirty" className="inline-flex items-center gap-1 text-warn" aria-label={plural(git.dirty, "uncommitted change")}>
						<span className="size-1.5 rounded-full bg-warn" />
						{!hasSync ? <span>{git.dirty}</span> : null}
					</span>
				) : (
					<span
						data-slot="git-dirty"
						className={cn("size-1.5 rounded-full bg-warn", !hasSync && "@[232px]/row:hidden")}
						aria-label={plural(git.dirty, "uncommitted change")}
					/>
				)
			) : null}
		</span>
	);
}
