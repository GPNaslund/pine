import { FolderIcon, ListFilterIcon, ListTreeIcon, type LucideIcon, MessageSquareIcon, ZapIcon } from "lucide-react";
import { cn } from "cn";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SidebarMenuButton } from "@/components/ui/sidebar";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { HoverTooltip } from "@/components/hover-tooltip";
import { GROUP_LABEL, type GroupBy, isLens, type Lens, LENS_ABOUT, LENS_LABEL, LENSES } from "../lenses.ts";

const LENS_ICON: Record<Lens, LucideIcon> = {
	all: MessageSquareIcon,
	projects: FolderIcon,
	automations: ZapIcon,
};


export function LensBar({ lens, onChange }: { lens: Lens; onChange: (lens: Lens) => void }) {
	const picked = (value: string) => {
		if (isLens(value)) onChange(value);
	};
	return (
		<Tabs data-slot="lens-bar" data-lens={lens} value={lens} onValueChange={picked} className="min-w-0 flex-1 [-webkit-app-region:no-drag]">
			<TabsList aria-label="What the side bar lists" className="w-full">
				{LENSES.map((l) => {
					const Icon = LENS_ICON[l];
					return (
						<HoverTooltip key={l}>
							<TooltipTrigger render={<TabsTrigger value={l} data-lens={l} aria-label={LENS_LABEL[l]} className="min-w-0 px-0" />}>
								<Icon />
							</TooltipTrigger>
							<TooltipContent>{`${LENS_LABEL[l]}: ${LENS_ABOUT[l]}`}</TooltipContent>
						</HoverTooltip>
					);
				})}
			</TabsList>
		</Tabs>
	);
}

/** A filter of a lens's Filter menu, with how many of the listed things it keeps by itself. */
export interface LensFilterItem<T extends string = string> {
	id: T;
	label: string;
	count: number;
}

/**
 * A lens's filters as a data table's faceted filter: an icon at the end of a lens's toolbar, before the group-by one and
 * at its size, opening a menu with its label, a checkbox item for each filter with how many it keeps (muted, at the
 * end), and Clear filters while one is on. With filters on, the button stands active, as a pressed chip does, and says
 * how many inside it (stock has no corner badge for a menu button).
 */
export function FilterMenu<T extends string>({ filters, on, onChange, onClear }: { filters: ReadonlyArray<LensFilterItem<T>>; on: readonly T[]; onChange: (id: T, on: boolean) => void; onClear: () => void }) {
	const label = on.length ? `Filter: ${filters.filter((f) => on.includes(f.id)).map((f) => f.label).join(", ")}` : "Filter";
	return (
		<DropdownMenu>
			<HoverTooltip>
				<TooltipTrigger render={<DropdownMenuTrigger render={<SidebarMenuButton data-lens-action="filter" data-value={on.join(",") || undefined} isActive={on.length > 0} className={cn("flex-none aria-expanded:bg-sidebar-accent", on.length ? "w-auto" : "w-8")} aria-label={label} />} />}>
					<ListFilterIcon />
					{on.length ? <span data-slot="filter-count" className="tabular-nums">{on.length}</span> : null}
				</TooltipTrigger>
				<TooltipContent>{label}</TooltipContent>
			</HoverTooltip>
			<DropdownMenuContent align="end" className="w-fit min-w-44">
				<DropdownMenuGroup>
					<DropdownMenuLabel>Filter</DropdownMenuLabel>
					{filters.map((f) => (
						<DropdownMenuCheckboxItem key={f.id} data-filter={f.id} checked={on.includes(f.id)} onCheckedChange={(checked) => onChange(f.id, checked)}>
							{f.label}
							<DropdownMenuShortcut className="tabular-nums">{f.count}</DropdownMenuShortcut>
						</DropdownMenuCheckboxItem>
					))}
				</DropdownMenuGroup>
				{on.length ? (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuGroup>
							<DropdownMenuItem data-lens-action="clear-filters" onClick={onClear}>Clear filters</DropdownMenuItem>
						</DropdownMenuGroup>
					</>
				) : null}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/**
 * How a lens's list is grouped: an icon at the end of a lens's toolbar, as a data table's View menu sits at
 * the end of its toolbar, with the ways the lens offers as a radio group. `fallback` is the way the lens takes until
 * one is picked; with another, the button stands active, as a pressed chip does. `label`: what a way is called there.
 */
export function GroupByMenu<T extends GroupBy>({ value, options, fallback, onChange, label: named = (by) => GROUP_LABEL[by] }: { value: T; options: readonly T[]; fallback: T; onChange: (value: T) => void; label?: (by: T) => string }) {
	const label = `Group by: ${named(value)}`;
	return (
		<DropdownMenu>
			<HoverTooltip>
				<TooltipTrigger render={<DropdownMenuTrigger render={<SidebarMenuButton data-lens-action="group-by" data-value={value} isActive={value !== fallback} className="w-8 flex-none aria-expanded:bg-sidebar-accent" aria-label={label} />} />}>
					<ListTreeIcon />
				</TooltipTrigger>
				<TooltipContent>{label}</TooltipContent>
			</HoverTooltip>
			<DropdownMenuContent align="end" className="w-fit min-w-40">
				<DropdownMenuGroup>
					<DropdownMenuLabel>Group by</DropdownMenuLabel>
					<DropdownMenuRadioGroup value={value} onValueChange={(picked) => (options.includes(picked as T) ? onChange(picked as T) : undefined)}>
						{options.map((o) => <DropdownMenuRadioItem key={o} value={o} data-group-by={o}>{named(o)}</DropdownMenuRadioItem>)}
					</DropdownMenuRadioGroup>
				</DropdownMenuGroup>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

