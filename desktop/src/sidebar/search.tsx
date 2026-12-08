import { SearchIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SidebarMenuButton } from "@/components/ui/sidebar";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { HoverTooltip } from "@/components/hover-tooltip";
import type { Lens } from "../lenses.ts";
import { store, useModel } from "../model.ts";

const PLACEHOLDER: Record<Lens, string> = {
	all: "Search conversations…",
	work: "Search work…",
	automations: "Search automations…",
};

const LABEL: Record<Lens, string> = {
	all: "Search conversations",
	work: "Search work",
	automations: "Search automations",
};

/**
 * Toolbar search trigger that opens a lightweight popover to narrow whatever the active sidebar lens currently shows
 * (after scope, filters, and group-by) by matching titles and contents. Non-modal so matching rows below stay directly
 * clickable while typing.
 */
export function SidebarSearch() {
	const s = useModel(store);
	const [open, setOpen] = useState(false);
	const input = useRef<HTMLInputElement>(null);
	const waiting = s.waitingForDaemon;
	const active = s.searchQuery.trim().length > 0;

	const onOpenChange = (next: boolean) => {
		setOpen(next);
		if (next) void s.refreshSaid();
	};

	const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
		if (e.key === "ArrowDown") {
			const first = document.querySelector<HTMLElement>("[data-slot=lens-list] [data-slot=sidebar-menu-button], [data-slot=lens-list] [role=option]");
			if (first) {
				e.preventDefault();
				setOpen(false);
				first.focus();
			}
		} else if (e.key === "Escape" && s.searchQuery) {
			e.preventDefault();
			e.stopPropagation();
			s.setSearchQuery("");
		}
	};

	const clear = () => {
		s.setSearchQuery("");
		input.current?.focus();
	};

	return (
		<Popover open={open} onOpenChange={onOpenChange}>
			<HoverTooltip disabled={open}>
				<TooltipTrigger
					render={
						<PopoverTrigger
							render={
								<SidebarMenuButton
									data-slot="search-trigger"
									isActive={active}
									disabled={waiting}
									className="w-8 flex-none"
									aria-label={active ? `${LABEL[s.lens]}: ${s.searchQuery}` : LABEL[s.lens]}
								/>
							}
						/>
					}
				>
					<SearchIcon />
				</TooltipTrigger>
				<TooltipContent side="bottom">{active ? `Searching “${s.searchQuery}”` : LABEL[s.lens]}</TooltipContent>
			</HoverTooltip>
			<PopoverContent align="end" side="bottom" sideOffset={6} initialFocus={input} className="w-60 p-1.5" data-slot="search-popover">
				<InputGroup data-slot="search-header" className="min-w-0">
					<InputGroupAddon>
						<SearchIcon />
					</InputGroupAddon>
					<InputGroupInput
						ref={input}
						data-slot="sidebar-search"
						type="text"
						disabled={waiting}
						aria-label={LABEL[s.lens]}
						placeholder={PLACEHOLDER[s.lens]}
						value={s.searchQuery}
						onChange={(e) => s.setSearchQuery(e.target.value)}
						onKeyDown={onKeyDown}
					/>
					{s.searchQuery && !waiting ? (
						<InputGroupAddon align="inline-end">
							<InputGroupButton size="icon-xs" aria-label="Clear search" onClick={clear}>
								<XIcon />
							</InputGroupButton>
						</InputGroupAddon>
					) : null}
				</InputGroup>
			</PopoverContent>
		</Popover>
	);
}
