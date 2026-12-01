import { ClockIcon, FolderIcon, type LucideIcon, MailIcon, PlusIcon, RadarIcon, RssIcon, SendIcon, WaypointsIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "cn";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SidebarGroup, SidebarMenu, SidebarMenuBadge, SidebarMenuButton, SidebarMenuItem } from "@/components/ui/sidebar";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { HoverTooltip } from "@/components/hover-tooltip";
import { FilterMenu, GroupByMenu } from "@/components/lens-bar";
import { StatusMark } from "@/components/status-mark";
import { api, type Route, type Schedule, type SourceInfo } from "../api.ts";
import { type Automation, automationSections, inScope, defaultGroupBy, groupings, groupLabel, routeAgents, scheduleAgents, sourceAgents, type Target, woken } from "../lenses.ts";
import { store, useModel } from "../model.ts";
import { ago, oneLine, until } from "../text.ts";
import { goTo, LISTS, openThing, routeSaid, subscriber, whenShort } from "../things.ts";
import { useLoad } from "../use-load.ts";
import { EveryAgentAvatar } from "@/components/agent-switcher";
import { ConversationsSkeleton, EntryRows, ForAgentItem, LensEmpty, LensScopeRow, LensSection } from "./rows.tsx";

const SOURCE_ICON: Record<string, LucideIcon> = {
	telegram: SendIcon,
	slack: SendIcon,
	matrix: SendIcon,
	discord: SendIcon,
	zulip: SendIcon,
	mail: MailIcon,
	smtp: MailIcon,
	feed: RssIcon,
	folder: FolderIcon,
	ftp: FolderIcon,
};

const WOKEN_SHOWN = 5;

type Automations = { key: string; sources: SourceInfo[]; schedules: Schedule[]; routes: Route[] };

/** Last loaded automations snapshot per host/LISTS version, so switching lenses back is instant. */
let cached: Automations | undefined;
/** The load under way for a host/LISTS version: the list and its Filter menu share it. */
let loading: { key: string; done: Promise<Automations> } | undefined;

/** The sources, schedules and routes, asked once per host and LISTS version for the list and the menu alike. */
function useAutomations() {
	const s = store;
	useModel(LISTS);
	const key = `${s.service.host ?? ""}:${LISTS.v}`;
	const loaded = useLoad(() => {
		if (loading?.key !== key) {
			const done = Promise.all([api.sources(), api.schedules(), api.routes()]).then(([sources, schedules, routes]) => (cached = { key, sources, schedules, routes }));
			loading = { key, done };
			done.catch(() => loading?.done === done && (loading = undefined));
		}
		return loading.done;
	}, [key]);
	return { data: loaded.data ?? (cached?.key === key ? cached : undefined), loading: loaded.loading };
}

/**
 * The end of the Automations lens's toolbar: its Filter menu, With errors (the sources whose last look or connection
 * failed, which their row marks), then how it is grouped: by kind (its default), by agent, or in one list.
 */
export function AutomationsView() {
	const s = store;
	const { data } = useAutomations();
	const errors = (data?.sources ?? []).filter((x) => x.error).length;
	return (
		<>
			<FilterMenu filters={[{ id: "errors" as const, label: "With errors", count: errors }]} on={s.lensFilters.automations.filters} onChange={(id, on) => s.setFilter("automations", id, on)} onClear={() => s.clearFilters("automations")} />
			<GroupByMenu value={s.groupByOf("automations")} options={groupings("automations", s.lensFilters.automations.agents)} fallback={defaultGroupBy("automations", [])} label={(by) => groupLabel("automations", by, [])} onChange={(by) => s.setGroupBy("automations", by)} />
		</>
	);
}

/** Under the lens bar: the agent picker, as in the other lenses; what is every agent's stays listed whoever is picked. */
export function AutomationsHeader() {
	return <LensScopeRow lens="automations" />;
}

/**
 * The `+` of the Automations lens: a new source, schedule or route, each for the one agent picked, or from a submenu of
 * the agents picked with All agents first (`ForAgentItem`); a route is the main agent's, so it is for an agent's own.
 */
export function AutomationsAdd() {
	const s = store;
	const sole = s.soleScope("automations");
	const label = sole ? `New source, schedule or route for ${sole}` : "New source, schedule or route";
	return (
		<DropdownMenu>
			<HoverTooltip>
				<TooltipTrigger render={<DropdownMenuTrigger render={<SidebarMenuButton data-actions="lens" className="w-8 flex-none aria-expanded:bg-sidebar-accent" aria-label={label} />} />}>
					<PlusIcon />
				</TooltipTrigger>
				<TooltipContent>{label}</TooltipContent>
			</HoverTooltip>
			<DropdownMenuContent align="start" className="w-fit min-w-56">
				<DropdownMenuGroup>
					<ForAgentItem lens="automations" action="source" every icon={<RadarIcon />} label={(id) => `New source for ${id}…`} many="New source for…" onPick={(agent) => openThing({ kind: "source", agent })} />
					<ForAgentItem lens="automations" action="schedule" every icon={<ClockIcon />} label={(id) => `New schedule for ${id}…`} many="New schedule for…" onPick={(agent) => openThing({ kind: "schedule", agent })} />
					<ForAgentItem lens="automations" action="route" every icon={<WaypointsIcon />} label={(id) => `New route for ${id}…`} many="New route for…" onPick={(agent) => openThing({ kind: "route", agent })} />
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/** A source, a schedule or a route. `every`: it is every agent's, said by the All agents avatar at its end where no section says it. */
function AutomationRow({ kind, name, icon: Icon, to, about, trail, failed, every = false, onOpen }: { kind: string; name: string; icon: LucideIcon; to?: string; about: string; trail?: string; failed?: boolean; every?: boolean; onOpen: () => void }) {
	return (
		<SidebarMenuItem data-automation={kind} data-name={name} className="[-webkit-app-region:no-drag]">
			<SidebarMenuButton className={cn((trail || failed) && "pr-16")} title={about} onClick={onOpen}>
				<Icon className="text-faint" />
				<span className="truncate">{name}</span>
				<span className="min-w-0 flex-1 truncate text-muted-foreground">{to ? `→ ${to}` : null}</span>
				{every ? <EveryAgentAvatar size="sm" className="data-[size=sm]:size-4" /> : null}
			</SidebarMenuButton>
			{failed ? <SidebarMenuBadge><StatusMark standing="failed" /></SidebarMenuBadge> : trail ? <SidebarMenuBadge>{trail}</SidebarMenuBadge> : null}
		</SidebarMenuItem>
	);
}

export function AutomationsBody() {
	const s = store;
	const { data, loading: waiting } = useAutomations();
	if (!data && waiting) return <SidebarGroup className="gap-1"><ConversationsSkeleton /></SidebarGroup>;
	const heard = data?.sources ?? [];
	const timed = data?.schedules ?? [];
	const ruled = data?.routes ?? [];
	// With errors keeps the sources that failed, and so no schedule and no route.
	const errors = s.lensFilters.automations.filters.includes("errors");
	const shows = (k: "sources" | "schedules" | "routes") => !errors || k === "sources";
	const targets: Target[] = [
		...heard.flatMap((x) => x.subscribers.filter((who) => who !== "all agents").map(subscriber)),
		...timed.flatMap((x) => (x.scope === "global" ? s.agents.map((a) => ({ agent: a.id, session: "main" })) : [{ agent: x.scope, session: x.session ?? "main" }])),
		...ruled.flatMap((r) => (r.agent ? [{ agent: r.agent, session: r.session ?? "main" }] : [])),
	];
	const woke = !errors ? woken(targets, s.scopedEntries("automations")).slice(0, WOKEN_SHOWN) : [];
	const openSource = (x: SourceInfo) => {
		const find = `[data-find="source:${x.scope}:${x.name}"]`;
		goTo(x.scope === "global" || !s.agent(x.scope) ? { section: "events", find } : { section: "agents", agent: x.scope, find });
	};
	const nothing = !heard.length && !timed.length && !ruled.length;
	const main = s.agents.find((x) => x.main)?.id ?? "main";
	const by = s.groupByOf("automations");
	const scope = s.lensFilters.automations.agents;
	// Every agent's is said on the row itself, but by agent, where its section says it.
	const every = (agents: string[] | "all") => agents === "all" && by !== "agent";
	// Every row, with whose it is (`Automation`), as the chips keep them; sections cut them by kind, by agent or not at all.
	type Item = Automation & { row: ReactNode };
	const items: Item[] = [
		...(shows("sources") ? heard.filter((x) => !errors || x.error).map((x) => ({ kind: "source" as const, name: x.name, agents: sourceAgents(x), row: <AutomationRow key={`source:${x.scope}:${x.name}`} every={every(sourceAgents(x))} kind="source" name={x.name} icon={SOURCE_ICON[x.type] ?? RadarIcon} to={x.subscribers.map((who) => (who === "all agents" ? who : subscriber(who).agent)).filter((who, i, list) => list.indexOf(who) === i).join(", ")} about={`${x.name} (${x.type})${x.description ? `: ${x.description}` : ""}${x.error ? `. ${x.error}` : x.last ? `. Last reported ${ago(x.last.ts)}` : ". Nothing reported yet"}`} trail={x.last ? ago(x.last.ts).replace(" ago", "") : undefined} failed={Boolean(x.error)} onOpen={() => openSource(x)} /> })) : []),
		...(shows("schedules") ? timed.map((x) => ({ kind: "schedule" as const, name: x.name, agents: scheduleAgents(x), row: <AutomationRow key={`schedule:${x.scope}:${x.name}`} every={every(scheduleAgents(x))} kind="schedule" name={x.name} icon={ClockIcon} to={x.scope === "global" ? "all agents" : x.scope} about={`${x.name}: ${whenShort(x)}${x.task ? ` · ${oneLine(x.task)}` : ""}`} trail={x.next ? until(x.next) : undefined} onOpen={() => openThing({ kind: "schedule", schedule: x })} /> })) : []),
		...(shows("routes") ? ruled.map((r) => {
			const said = routeSaid(r);
			return { kind: "route" as const, name: r.name, agents: routeAgents(r, main), row: <AutomationRow key={`route:${r.name}`} kind="route" name={r.name} icon={WaypointsIcon} to={r.agent ?? r.run?.agent} about={`when ${said.when}: ${said.then}`} onOpen={() => openThing({ kind: "route", route: r })} /> };
		}) : []),
	].filter((x) => inScope(x, scope));
	return (
		<div data-slot="lens-list" data-lens="automations" data-group-by={by} className="flex flex-col">
			{nothing ? <LensEmpty title="Nothing runs by itself">Add one above, or ask an agent to watch something or to do something at a time: “watch ~/Scans”, “every morning at 7, read my mail”.</LensEmpty> : null}
			{/* By kind each section counts its rows; by agent the label is the agent, each row's icon says its kind. */}
			{automationSections(items, by, scope).map((x) => (
				<LensSection key={x.name} lens="automations" name={x.name} label={x.label} agent={x.agent} every={x.every} count={by === "kind" ? x.items.length : undefined}>
					<SidebarMenu>{x.items.map((i) => i.row)}</SidebarMenu>
				</LensSection>
			))}
			{woke.length ? <LensSection lens="automations" name="woke" label="Recently woke"><EntryRows label="Conversations that sources, schedules and routes wake" entries={woke} showAgent /></LensSection> : null}
		</div>
	);
}
