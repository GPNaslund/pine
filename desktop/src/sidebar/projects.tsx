import { FolderClosedIcon, FolderIcon, FolderOpenIcon, GitBranchIcon, GitBranchPlusIcon, MessageSquarePlusIcon, PlusIcon, StarIcon, StarOffIcon } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useEffect, useRef } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { SidebarGroup, SidebarGroupAction, SidebarMenu, SidebarMenuAction, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { Spinner } from "@/components/ui/spinner";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { HoverTooltip } from "@/components/hover-tooltip";
import { GroupByMenu } from "@/components/lens-bar";
import { defaultGroupBy, groupings, groupLabel, type Project, projects, projectKey, type WorktreeGroup, worktreeKey } from "../lenses.ts";
import { store } from "../model.ts";
import { baseName, plural, tilde } from "../text.ts";
import { ConversationsSkeleton, EntryRows, INDENT, LensEmpty, ForAgentItem, LensScopeRow, LensSection, pinnedFirst, pinMenu, RowFilterMenu } from "./rows.tsx";

export function ProjectsHeader() {
	return <LensScopeRow lens="projects" />;
}

/**
 * The `+` of the Projects lens: a folder opened for a conversation, and a new conversation in one of the projects
 * listed; each for the one agent picked, else from a submenu of the agents picked (`ForAgentItem`) or, for a project,
 * the app's question of which agent.
 */
export function ProjectsAdd() {
	const s = store;
	const sole = s.soleScope("projects");
	const label = sole ? `Open a folder or a project with ${sole}` : "Open a folder or a project";
	const listed = s.projectsOf(s.scopedEntries("projects"));
	const pickFolder = async (agent: string | undefined) => {
		const dir = await s.chooseFolder(agent ? `Choose a folder for a conversation with ${agent}` : "Choose a folder for a conversation");
		if (dir) await s.openFolder(dir, agent);
	};
	return (
		<DropdownMenu>
			<HoverTooltip>
				<TooltipTrigger render={<DropdownMenuTrigger render={<SidebarMenuButton data-actions="lens" data-lens-action="folder" className="w-8 flex-none aria-expanded:bg-sidebar-accent" aria-label={label} aria-busy={s.choosingFolder || undefined} disabled={s.choosingFolder} />} />}>
					{s.choosingFolder ? <Spinner /> : <PlusIcon />}
				</TooltipTrigger>
				<TooltipContent>{label}</TooltipContent>
			</HoverTooltip>
			<DropdownMenuContent align="start" className="w-fit min-w-56">
				<DropdownMenuGroup>
					<ForAgentItem lens="projects" action="open-folder" icon={<FolderIcon />} label={(id) => `Open a folder with ${id}…`} many="Open a folder with…" onPick={(id) => void pickFolder(id)} />
					{listed.length ? (
						<DropdownMenuSub>
							<DropdownMenuSubTrigger data-lens-action="in-project"><MessageSquarePlusIcon />New conversation in…</DropdownMenuSubTrigger>
							<DropdownMenuSubContent className="w-fit min-w-40">
								<DropdownMenuGroup>
									{listed.map((pr) => <DropdownMenuItem key={pr.folder} data-folder={pr.folder} title={tilde(pr.folder)} onClick={() => void s.openFolder(pr.folder, sole)}><FolderIcon />{baseName(pr.folder)}</DropdownMenuItem>)}
								</DropdownMenuGroup>
							</DropdownMenuSubContent>
						</DropdownMenuSub>
					) : null}
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** The end of the Projects lens's toolbar: its Filter menu, then how it is grouped: by folder (its default) or by agent, which one agent in scope does not offer. */
export function ProjectsView() {
	const s = store;
	const scope = s.lensFilters.projects.agents;
	return (
		<>
			<RowFilterMenu lens="projects" />
			<GroupByMenu value={s.groupByOf("projects")} options={groupings("projects", scope)} fallback={defaultGroupBy("projects", scope)} label={(by) => groupLabel("projects", by, scope)} onChange={(by) => s.setGroupBy("projects", by)} />
		</>
	);
}

function WorktreeLine({ group, inset = 0 }: { group: WorktreeGroup; inset?: number }) {
	const s = store;
	const holder = group.entries[0];
	const key = worktreeKey(group.path);
	const pinned = s.lensPins.has(key);
	return (
		<SidebarMenu>
			<SidebarMenuItem data-slot="worktree-line" data-worktree={group.branch} data-pinned={pinned || undefined} className="[-webkit-app-region:no-drag]" onContextMenu={(e) => (e.preventDefault(), void pinMenu(key))}>
				<SidebarMenuButton className={INDENT[Math.min(inset, INDENT.length - 1)]} title={`${group.branch} in ${tilde(group.repo)}, made from ${group.base}. Merge, update or discard it`} onClick={() => holder && void s.openWorktree(holder.agent, holder.c.session)}>
					{pinned ? <StarIcon className="text-faint" /> : <GitBranchIcon className="text-faint" />}
					<code className="min-w-0 flex-1 truncate">{group.branch}</code>
				</SidebarMenuButton>
			</SidebarMenuItem>
		</SidebarMenu>
	);
}

/** A project's folder split for its label: its name, and where it lies (home as ~). */
function placeOf(folder: string) {
	const name = baseName(folder);
	return { name, within: tilde(folder).slice(0, -name.length).replace(/\/+$/, "") };
}

/** A new worktree of a project, named by the owner: a conversation opens in it, with the one agent picked or the one the app asks for. */
async function newWorktree(folder: string): Promise<void> {
	const s = store;
	const worktree = await s.pick({ title: `Name of the new worktree in ${baseName(folder)}`, items: [], free: true, placeholder: "A short name, such as dark-mode" });
	if (worktree?.trim()) await s.openFolder(folder, s.soleScope("projects"), worktree.trim());
}

/** What stands under a project: its conversations, then its worktrees, each a line with its conversations one step in. `inset`: the steps in of its conversations. */
function ProjectRows({ project, inset }: { project: Project; inset: number }) {
	const s = store;
	const name = baseName(project.folder);
	return (
		<>
			{project.entries.length ? <EntryRows label={`Conversations in ${name}`} entries={project.entries} inset={inset} showAgent={s.rowsNameAgent("projects")} /> : null}
			{pinnedFirst(project.worktrees, (w) => worktreeKey(w.path)).map((w) => (
				<div key={w.path} className="flex flex-col gap-1">
					<WorktreeLine group={w} inset={inset} />
					<EntryRows label={`Conversations in the worktree ${w.branch}`} entries={w.entries} inset={inset + 1} showAgent={s.rowsNameAgent("projects")} />
				</div>
			))}
		</>
	);
}

/**
 * The Projects lens by folder: each project a section (`LensSection`), its folder's name for its label, with its
 * path as the label's title, a star when it is pinned, and the group's action, a menu: a new conversation in it, a new
 * worktree, pin. A right click on the label pins it too.
 */
function ProjectSection({ project }: { project: Project }) {
	const s = store;
	const key = projectKey(project.folder);
	const { name } = placeOf(project.folder);
	const pinned = s.lensPins.has(key);
	return (
		<LensSection
			lens="projects"
			name={key}
			label={name}
			icon={pinned ? <StarIcon className="text-faint" /> : undefined}
			title={`${tilde(project.folder)}: ${plural(project.count, "conversation")}`}
			onContextMenu={(e) => (e.preventDefault(), void pinMenu(key))}
			data={{ "data-folder": project.folder, "data-pinned": pinned ? "" : undefined }}
			action={
				<DropdownMenu>
					<HoverTooltip>
						<TooltipTrigger render={<DropdownMenuTrigger render={<SidebarGroupAction data-project-action="menu" className="aria-expanded:bg-sidebar-accent md:opacity-0 group-hover/collapsible:opacity-100 group-focus-within/collapsible:opacity-100 aria-expanded:opacity-100" aria-label={`New in ${name}`} />} />}>
							<PlusIcon />
						</TooltipTrigger>
						<TooltipContent>{`New in ${name}`}</TooltipContent>
					</HoverTooltip>
					<DropdownMenuContent align="end" className="w-fit min-w-56">
						<DropdownMenuGroup>
							<DropdownMenuItem data-project-action="conversation" onClick={() => void s.openFolder(project.folder, s.soleScope("projects"))}><MessageSquarePlusIcon />{`New conversation in ${name}`}</DropdownMenuItem>
							<DropdownMenuItem data-project-action="worktree" onClick={() => void newWorktree(project.folder)}><GitBranchPlusIcon />{`New worktree in ${name}…`}</DropdownMenuItem>
						</DropdownMenuGroup>
						<DropdownMenuSeparator />
						<DropdownMenuGroup>
							<DropdownMenuItem data-project-action="pin" onClick={() => s.toggleLensPin(key)}>{pinned ? <StarOffIcon /> : <StarIcon />}{pinned ? "Unpin" : "Pin"}</DropdownMenuItem>
						</DropdownMenuGroup>
					</DropdownMenuContent>
				</DropdownMenu>
			}
		>
			<ProjectRows project={project} inset={0} />
		</LensSection>
	);
}

/** A project as a row that folds, in an agent's section of the Projects lens by agent, where a section in a section would be one level too many. */
function ProjectGroup({ project }: { project: Project }) {
	const s = store;
	const key = projectKey(project.folder);
	const open = !s.folded.has(key);
	const { name, within } = placeOf(project.folder);
	const pinned = s.lensPins.has(key);
	const Icon = pinned ? StarIcon : open ? FolderOpenIcon : FolderClosedIcon;
	return (
		<div data-slot="project" data-folder={project.folder} data-state={open ? "open" : "closed"} data-pinned={pinned || undefined} className="flex flex-col gap-1">
			<Collapsible open={open} onOpenChange={() => s.toggleFold(key)}>
				<SidebarMenu>
					<SidebarMenuItem className="[-webkit-app-region:no-drag]" onContextMenu={(e) => (e.preventDefault(), void pinMenu(key))}>
						<CollapsibleTrigger render={<SidebarMenuButton title={`${project.folder}: ${plural(project.count, "conversation")}`} />}>
							<Icon className="text-faint" />
							<span data-slot="project-name" className="truncate">{name}</span>
							<span className="min-w-0 flex-1 truncate text-muted-foreground">{within}</span>
						</CollapsibleTrigger>
						<HoverTooltip><TooltipTrigger render={<SidebarMenuAction showOnHover data-project-action="worktree" onClick={() => void newWorktree(project.folder)} aria-label={`New worktree in ${name}`} />}><PlusIcon /></TooltipTrigger><TooltipContent>{`New worktree in ${name}`}</TooltipContent></HoverTooltip>
					</SidebarMenuItem>
				</SidebarMenu>
				<CollapsibleContent>
					<div className="flex flex-col gap-1">
						<ProjectRows project={project} inset={1} />
					</div>
				</CollapsibleContent>
			</Collapsible>
		</div>
	);
}

export function ProjectsBody() {
	const s = store;
	const listRef = useRef<HTMLDivElement>(null);
	const reveal = s.pendingProjectReveal;
	useEffect(() => {
		if (!reveal) return;
		const folder = s.consumeProjectReveal();
		if (!folder) return;
		listRef.current?.querySelector(`[data-folder="${CSS.escape(folder)}"]`)?.scrollIntoView({ block: "nearest" });
	}, [reveal]);

	if (s.agents.length > 0 && s.conversations.size === 0) return <SidebarGroup className="gap-1"><ConversationsSkeleton /></SidebarGroup>;
	const by = s.groupByOf("projects");
	const sections = s.projectSections();
	const any = s.filtering("projects") || projects(s.allEntries()).length > 0;
	const listed = sections.some((x) => x.projects.length);
	return (
		<div ref={listRef} data-slot="lens-list" data-lens="projects" data-group-by={by} className="flex flex-col">
			{listed ? null : <LensEmpty title="No projects">{any ? "No project matches the filters above." : "Open a folder with an agent, and its conversations show here by folder."}</LensEmpty>}
			{/* By folder each project is a section; by agent each agent is one, and its projects are rows that fold, so that no section holds a section. */}
			{by === "agent" ? sections.map((x) => (
				<LensSection key={x.agent} lens="projects" name={`agent:${x.agent}`} label={x.agent} agent={x.agent}>
					{x.projects.map((p) => <ProjectGroup key={p.folder} project={p} />)}
				</LensSection>
			)) : sections[0].projects.map((p) => <ProjectSection key={p.folder} project={p} />)}
		</div>
	);
}
