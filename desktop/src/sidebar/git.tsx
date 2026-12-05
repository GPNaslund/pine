import { GitBranchIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "cn";
import type { GitBrief, GitPrBrief } from "../api.ts";
import { count, plural } from "../text.ts";

/**
 * Deterministic `@container/row` shedding order shared by folder chips and worktree rows:
 *   1. diff (`+added −removed`) sheds below 264px when PR or stack is present (232px on plain rows)
 *   2. stack (`index/size`)     sheds below 232px row (~248px sidebar)
 *   3. PR (`#number` + CI dot)  sheds below 212px row (~228px sidebar), folding to a CI dot when checks exist
 *   4. sync (`↑ahead ↓behind`)  sheds below 200px row (~216px sidebar)
 *   5. branch label / row-git   sheds below 190px row (~206px sidebar; SIDE_MIN is 180px)
 */
const SHOW_DIFF_LATE = "hidden @[264px]/row:inline-flex";
const SHOW_DIFF = "hidden @[232px]/row:inline-flex";
const SHOW_STACK = "hidden @[232px]/row:inline";
const SHOW_PR = "hidden @[212px]/row:inline-flex";
const SHOW_SYNC = "hidden @[200px]/row:inline-flex";
const SHOW_BRANCH = "hidden @[190px]/row:inline";
const SHOW_ROW_GIT = "hidden @[190px]/row:inline-flex";

/** Semantic text color token for a pull request's state. */
export function prTone(state: GitPrBrief["state"]): string {
	if (state === "open") return "text-info";
	if (state === "merged") return "text-add";
	return "text-faint";
}

/** Semantic background color token for a 6px CI status dot. */
export function ciDotTone(ci: GitPrBrief["ci"]): string | undefined {
	if (ci === "pass") return "bg-add";
	if (ci === "fail") return "bg-del";
	if (ci === "pending") return "bg-warn";
	return undefined;
}

/** Semantic text color token for a CI status label. */
export function ciTextTone(ci: GitPrBrief["ci"]): string | undefined {
	if (ci === "pass") return "text-add";
	if (ci === "fail") return "text-del";
	if (ci === "pending") return "text-warn";
	return undefined;
}

/** Plain-language label for a CI check status. */
export function ciLabel(ci: NonNullable<GitPrBrief["ci"]>): string {
	if (ci === "pass") return "CI passing";
	if (ci === "fail") return "CI failing";
	return "CI pending";
}

/** Whether a worktree row has inline git status worth showing beside its title. */
export function hasGitCounts(git: GitBrief | undefined): boolean {
	return Boolean(git && !git.gone && (git.merged || git.ahead > 0 || git.behind > 0 || git.dirty > 0 || (git.added ?? 0) > 0 || (git.removed ?? 0) > 0 || git.pr || git.stack));
}

/** Plain-language summary of git state for a folder's or worktree's tooltip (never truncated). */
export function gitTitle(git: GitBrief, kind: "folder" | "worktree"): string {
	if (git.gone) return "worktree folder missing";
	const parts: string[] = [];
	if (kind === "folder" && git.branch) parts.push(`branch ${git.branch}`);
	if (kind === "worktree" && git.merged && !git.dirty) {
		parts.push(git.base ? `merged into ${git.base}` : "merged");
	} else {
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
	}
	if (git.pr) {
		const ci = git.pr.ci ? `, ${ciLabel(git.pr.ci)}` : "";
		const prSummary = `PR #${git.pr.number} (${git.pr.state}${ci})`;
		parts.push(git.pr.title ? `${prSummary}: ${git.pr.title}` : prSummary);
	}
	if (git.stack) {
		const edge = git.branch ? `${git.stack.parent} ← ${git.branch}` : `on ${git.stack.parent}`;
		parts.push(`stack ${git.stack.index}/${git.stack.size} (${edge})`);
	}
	return parts.join(" · ");
}

/**
 * Calm unified git chip for a folder header (`ProjectLine`): checked-out branch, optional `#PR` + CI dot,
 * upstream sync (`↑↓`), and a quiet dirty dot (`•`). Sheds PR then sync then branch name via `@container/row`
 * so narrow sidebars fold cleanly to `[⎇ ●]` without 1–2 character truncation.
 */
export function FolderGitChip({ git, className }: { git: GitBrief; className?: string }) {
	if (!git.branch) return null;
	const hasSync = git.ahead > 0 || git.behind > 0;
	const ciTone = ciDotTone(git.pr?.ci);
	const collapsedSyncTone = !git.dirty && !ciTone && hasSync ? (git.behind > 0 ? "bg-warn" : "bg-add") : undefined;
	return (
		<Badge variant="secondary" data-slot="project-branch" className={cn("min-w-0 max-w-44 shrink", className)}>
			<GitBranchIcon data-icon="inline-start" />
			<span data-slot="git-branch" className={cn(SHOW_BRANCH, "truncate font-mono")}>{git.branch}</span>
			{git.pr ? (
				<span data-slot="git-pr" className={cn(SHOW_PR, "shrink-0 items-center gap-0.5 font-mono tabular-nums")}>
					<span className={prTone(git.pr.state)}>#{git.pr.number}</span>
					{ciTone ? <span data-slot="git-ci" className={cn("size-1.5 shrink-0 rounded-full", ciTone)} aria-label={ciLabel(git.pr.ci!)} /> : null}
				</span>
			) : null}
			{hasSync ? (
				<span data-slot="git-sync" className={cn(SHOW_SYNC, "shrink-0 items-center gap-1 font-mono tabular-nums")}>
					{git.ahead > 0 ? <span className="text-add">↑{count(git.ahead)}</span> : null}
					{git.behind > 0 ? <span className="text-warn">↓{count(git.behind)}</span> : null}
				</span>
			) : null}
			{ciTone ? (
				<span data-slot="git-ci-dot" className={cn("size-1.5 shrink-0 rounded-full @[212px]/row:hidden", ciTone)} aria-label={ciLabel(git.pr!.ci!)} />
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
 * vs base, dirty dot, stack position `index/size`, `#PR` + CI dot, or standalone merged badge).
 * Sheds diff, stack, PR (folding to its CI dot), then sync via `@container/row` so titles stay readable
 * down to SIDE_MIN.
 */
export function GitCounts({ git, className }: { git: GitBrief; className?: string }) {
	if (git.gone) return null;
	// A merged PR (`#number` in text-add) replaces the standalone merged badge so both never show together.
	if (git.merged && !git.dirty && !git.pr && !git.stack) {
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
	const hasRemote = Boolean(git.pr || git.stack);
	const showMerged = Boolean(git.merged && !git.dirty && git.pr?.state !== "merged");
	if (!hasSync && !git.dirty && !hasDiff && !hasRemote && !showMerged) return null;
	const ciTone = ciDotTone(git.pr?.ci);
	return (
		<span data-slot="row-git" className={cn(SHOW_ROW_GIT, "shrink-0 items-center gap-1 font-mono text-xs tabular-nums", className)}>
			{showMerged ? (
				<Badge variant="secondary">
					<span className="text-add">merged</span>
				</Badge>
			) : null}
			{hasSync ? (
				<span data-slot="git-sync" className={cn(SHOW_SYNC, "items-center gap-1")}>
					{git.ahead > 0 ? <span className="text-add">↑{count(git.ahead)}</span> : null}
					{git.behind > 0 ? <span className="text-warn">↓{count(git.behind)}</span> : null}
				</span>
			) : null}
			{hasDiff ? (
				<span data-slot="git-diff" className={cn(hasRemote ? SHOW_DIFF_LATE : SHOW_DIFF, "items-center gap-1")}>
					{added > 0 ? <span className="text-add">+{count(added)}</span> : null}
					{removed > 0 ? <span className="text-del">−{count(removed)}</span> : null}
				</span>
			) : null}
			{git.dirty > 0 ? (
				!hasDiff ? (
					<span data-slot="git-dirty" className="inline-flex items-center gap-1 text-warn" aria-label={plural(git.dirty, "uncommitted change")}>
						<span className="size-1.5 rounded-full bg-warn" />
						{!hasSync && !hasRemote ? <span>{git.dirty}</span> : null}
					</span>
				) : (
					<span
						data-slot="git-dirty"
						className={cn("size-1.5 rounded-full bg-warn", !hasSync && (hasRemote ? "@[264px]/row:hidden" : "@[232px]/row:hidden"))}
						aria-label={plural(git.dirty, "uncommitted change")}
					/>
				)
			) : null}
			{git.stack ? (
				<span data-slot="git-stack" className={cn(SHOW_STACK, "font-mono tabular-nums text-faint")}>
					{git.stack.index}/{git.stack.size}
				</span>
			) : null}
			{git.pr ? (
				<span data-slot="git-pr" className={cn(SHOW_PR, "items-center gap-0.5")}>
					<span className={prTone(git.pr.state)}>#{git.pr.number}</span>
					{ciTone ? <span data-slot="git-ci" className={cn("size-1.5 shrink-0 rounded-full", ciTone)} aria-label={ciLabel(git.pr.ci!)} /> : null}
				</span>
			) : null}
			{ciTone ? (
				<span data-slot="git-ci-dot" className={cn("size-1.5 shrink-0 rounded-full @[212px]/row:hidden", ciTone)} aria-label={ciLabel(git.pr!.ci!)} />
			) : null}
		</span>
	);
}
