import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef, useState } from "react";
import { ChevronsUpDownIcon, MinusIcon, PlusIcon } from "lucide-react";
import { useMediaQuery } from "usehooks-ts";
import { BotsIcon } from "@/components/bots-icon";
import { Avatar, AvatarFallback, AvatarGroup, AvatarGroupCount } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ScrollArea } from "@/components/ui/scroll-area";
import { SidebarMenuButton } from "@/components/ui/sidebar";
import { AgentAvatar } from "@/components/agent-avatar";
import { StatusMark } from "@/components/status-mark";
import type { Standing } from "@/standing";

type Agent = { id: string; color?: string; main?: boolean; description?: string; model?: string };

/** "All agents" in the place of an agent's avatar: the stock avatar with a neutral mark, at the size of the agent's. */
export function EveryAgentAvatar({ size = "default", className }: { size?: "default" | "sm"; className?: string }) {
	return (
		<Avatar size={size} data-agent="" className={className}>
			<AvatarFallback>
				<BotsIcon />
			</AvatarFallback>
		</Avatar>
	);
}

/**
 * Where a row of a picker of several is added to the pick or taken out of it: a small stock button at the end of the
 * row, where the pointer or the keyboard is (always on a touch screen), with a plus on a row not picked and a minus in
 * place of the stock check on a row picked. It is a ghost button on the highlighted row, and takes the outline variant
 * (its border and background) while the pointer is over the button itself, and always on a touch screen, where nothing
 * hovers. Its click is its own: the row's select does not follow and the picker stays open. It is no stop of the
 * keyboard and never takes the focus (the field keeps it, ⌘ or Ctrl with Return toggles), and is named for a screen reader.
 */
function Toggle({ id, on, onToggle }: { id: string; on: boolean; onToggle: (id: string) => void }) {
	const coarse = useMediaQuery("(pointer: coarse)");
	const [over, setOver] = useState(false);
	return (
		<Button
			variant={coarse || over ? "outline" : "ghost"}
			onPointerEnter={(e) => e.pointerType === "mouse" && setOver(true)}
			onPointerLeave={() => setOver(false)}
			size="icon-xs"
			tabIndex={-1}
			data-action={on ? "remove-agent" : "add-agent"}
			aria-label={`${on ? "Remove" : "Add"} ${id}`}
			className="absolute inset-y-0 right-1 my-auto opacity-0 group-hover/command-item:opacity-100 group-data-selected/command-item:opacity-100 pointer-coarse:opacity-100"
			onMouseDown={(e) => e.preventDefault()}
			onClick={(e) => {
				e.stopPropagation();
				onToggle(id);
			}}
		>
			{on ? <MinusIcon /> : <PlusIcon />}
		</Button>
	);
}

/**
 * What the side bar's pickers of an agent share, as shadcn's sidebar switches teams: a large menu button with an avatar,
 * a name and a line under it, which opens shadcn's searchable picker (Popover with Command): a field to find an agent,
 * every agent with what it calls for in a list that scrolls on its own, the one
 * `checked` marked with the stock check. `every` puts a first item before the agents (a choice of none in particular).
 * With `ticks`, several can be picked: each picked agent has the stock check, and a click on a row's plus or minus
 * (`Toggle`, where the pointer or the keyboard is), or on the row with ⌘ (Ctrl elsewhere: `toggleKey`), or that key
 * with Return, adds the agent or takes it out and keeps the picker open; a plain click picks that agent alone and
 * closes it. `children` comes
 * under the list, handed the way to close the picker. Put it in a `SidebarMenuItem`. `trigger` is handed to the stock
 * menu button (its data and its label).
 */
export function AgentPicker({ agents, checked, ticks, standing, onSelect, every, avatar, name, about, trigger, onClosed, returnFocus = true, open, onOpenChange, children }: { agents: Agent[]; checked?: string; ticks?: { picked: string[]; toggleKey: "meta" | "ctrl"; onToggle: (id: string) => void }; standing?: (id: string) => Standing | undefined; onSelect: (id: string) => void; every?: { label: string; onSelect: () => void }; avatar: ReactNode; name: string; about?: string; trigger: { [data: `data-${string}`]: string | undefined; "aria-label": string }; onClosed?: () => void; returnFocus?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void; children?: (close: () => void) => ReactNode }) {
	const [own, setOwn] = useState(false);
	const shown = open ?? own;
	const show = (to: boolean) => (onOpenChange ? onOpenChange(to) : setOwn(to));
	const close = () => show(false);
	// The keyboard goes to the field: a word finds an agent, the arrows go through the list.
	const find = useRef<HTMLInputElement>(null);
	// cmdk hands `onSelect` no event: whether a click ticks (with the modifier) is noted as the pointer goes down.
	const toggling = useRef(false);
	const press = (e: PointerEvent) => {
		toggling.current = ticks?.toggleKey === "meta" ? e.metaKey : e.ctrlKey;
	};
	// The same from the keyboard: Return with the key, before cmdk hands the highlighted row its select.
	const key = (e: KeyboardEvent) => {
		if (ticks && e.key === "Enter") toggling.current = ticks.toggleKey === "meta" ? e.metaKey : e.ctrlKey;
	};
	const choose = (id: string) => {
		const tick = toggling.current;
		toggling.current = false;
		if (ticks && tick) return ticks.onToggle(id);
		close();
		onSelect(id);
	};
	const everyChecked = ticks ? ticks.picked.length === 0 : checked === undefined;
	const row = (a: Agent) => {
		const on = ticks ? ticks.picked.includes(a.id) : a.id === checked;
		return (
			<CommandItem key={a.id} value={a.id} className={ticks ? "hover:[&>svg:last-child]:opacity-0 data-selected:[&>svg:last-child]:opacity-0 pointer-coarse:[&>svg:last-child]:opacity-0" : undefined} onPointerDown={ticks ? press : undefined} onSelect={() => choose(a.id)} data-slot="agent-option" data-agent={a.id} data-standing={standing?.(a.id)} data-checked={on} aria-current={on || undefined}>
				<AgentAvatar agent={a} size="sm" />
				<span className="min-w-0 flex-1 truncate">{a.id}</span>
				<StatusMark standing={standing?.(a.id)} />
				{ticks ? <Toggle id={a.id} on={on} onToggle={ticks.onToggle} /> : null}
			</CommandItem>
		);
	};
	return (
		<Popover open={shown} onOpenChange={show} onOpenChangeComplete={(opened) => !opened && onClosed?.()}>
			<PopoverTrigger render={<SidebarMenuButton size="lg" {...trigger} />}>
				{avatar}
				<span className="grid min-w-0 flex-1 leading-tight">
					<span data-slot="agent-name" className="truncate font-medium">{name}</span>
					{about ? <span className="truncate text-xs text-muted-foreground">{about}</span> : null}
				</span>
				<ChevronsUpDownIcon className="text-muted-foreground" />
			</PopoverTrigger>
			<PopoverContent align="start" className="w-(--anchor-width) min-w-56 p-0" initialFocus={find} finalFocus={returnFocus} data-agent-menu="">
				<Command onKeyDown={key}>
					<CommandInput ref={find} placeholder="Find an agent" aria-label="Find an agent" />
					{/* The list is unbounded: the agents scroll inside it, what comes under them stays in reach. */}
					<CommandList className="max-h-none">
						<CommandEmpty>No agent found.</CommandEmpty>
												<CommandGroup heading="Agents">
							{every ? (
								<CommandItem value={every.label} onSelect={() => (close(), every.onSelect())} data-slot="every-option" data-checked={everyChecked} aria-current={everyChecked || undefined}>
									<EveryAgentAvatar size="sm" />
									<span className="min-w-0 flex-1 truncate">{every.label}</span>
								</CommandItem>
							) : null}
							{/* The agents scroll on their own; the bar shows while the pointer is over it or the list moves, the edges fade. */}
							<ScrollArea data-slot="agent-list" className="*:data-[slot=scroll-area-viewport]:max-h-72 *:data-[slot=scroll-area-viewport]:scroll-fade *:data-[slot=scroll-area-scrollbar]:opacity-0 *:data-[slot=scroll-area-scrollbar]:transition-opacity *:data-[slot=scroll-area-scrollbar]:data-hovering:opacity-100 *:data-[slot=scroll-area-scrollbar]:data-scrolling:opacity-100">
								{agents.map(row)}
							</ScrollArea>
						</CommandGroup>
						{children ? (
							<>
								<CommandSeparator alwaysRender />
								{children(close)}
							</>
						) : null}
					</CommandList>
				</Command>
			</PopoverContent>
		</Popover>
	);
}

/**
 * What comes under the agents in the Conversations lens's picker, always in reach: the actions of the one agent picked
 * (`children`, handed the way to close the picker: `CommandGroup`s whose `CommandItem`s are `forceMount`, so that
 * finding an agent keeps them), then New agent.
 */
function AgentActions({ close, onNewAgent, children }: { close: () => void; onNewAgent: () => void; children?: (close: () => void) => ReactNode }) {
	return (
		<>
			{children ? (
				<>
					{children(close)}
					<CommandSeparator alwaysRender />
				</>
			) : null}
			<CommandGroup forceMount>
				<CommandItem forceMount value="new agent" data-action="new-agent" onSelect={() => (close(), onNewAgent())}>
					<PlusIcon />
					New agent…
				</CommandItem>
			</CommandGroup>
		</>
	);
}

/** How many avatars the button of a scope of several agents draws before it counts the rest. */
const GROUP_SHOWN = 3;

/**
 * Whose conversations a lens lists, in the switcher's shape: "All agents" first, then every agent, each with a plus to
 * add it to the pick or a minus to take it out (`AgentPicker`'s `ticks`). The button shows All agents when none is
 * picked, the agent when one is, and their avatars and how many when several are. With `onNewAgent` (the Conversations lens), New agent comes under the list, and before it `actions`: what can be done
 * to the one agent picked (rename, color, settings, remove).
 */
export function AgentScopePicker({ agents, picked, standing, toggleKey, onPick, onToggle, onNewAgent, actions, onClosed, returnFocus = true, open, onOpenChange }: { agents: Agent[]; picked: string[]; standing?: (id: string) => Standing | undefined; toggleKey: "meta" | "ctrl"; onPick: (agent: string | undefined) => void; onToggle: (agent: string) => void; onNewAgent?: () => void; actions?: (close: () => void) => ReactNode; onClosed?: () => void; returnFocus?: boolean; open?: boolean; onOpenChange?: (open: boolean) => void }) {
	const chosen = picked.flatMap((id) => agents.find((a) => a.id === id) ?? []);
	const one = chosen.length === 1 ? chosen[0] : undefined;
	const every = "All agents";
	const name = one ? one.id : chosen.length ? `${chosen.length} agents` : every;
	return (
		<AgentPicker
			agents={agents}
			ticks={{ picked: chosen.map((a) => a.id), toggleKey, onToggle }}
			standing={standing}
			onSelect={(id) => onPick(id)}
			every={{ label: every, onSelect: () => onPick(undefined) }}
			avatar={one ? <AgentAvatar agent={one} /> : chosen.length ? (
				<AvatarGroup data-slot="scope-avatars">
					{chosen.slice(0, GROUP_SHOWN).map((a) => <AgentAvatar key={a.id} agent={a} />)}
					{chosen.length > GROUP_SHOWN ? <AvatarGroupCount>{`+${chosen.length - GROUP_SHOWN}`}</AvatarGroupCount> : null}
				</AvatarGroup>
			) : <EveryAgentAvatar />}
			name={name}
			about={one ? one.description || one.model : chosen.length ? chosen.map((a) => a.id).join(", ") : agents.length === 1 ? "1 agent" : `${agents.length} agents`}
			trigger={{ "data-slot": "lens-scope", "data-value": chosen.map((a) => a.id).join(",") || undefined, "data-agent": one?.id, "aria-label": `${name}: show other agents' conversations` }}
			onClosed={onClosed}
			returnFocus={returnFocus}
			open={open}
			onOpenChange={onOpenChange}
		>
			{onNewAgent ? (close) => <AgentActions close={close} onNewAgent={onNewAgent}>{one ? actions : undefined}</AgentActions> : undefined}
		</AgentPicker>
	);
}
