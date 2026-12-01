import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, within } from "storybook/test";
import { SidebarMenu, SidebarMenuItem, SidebarProvider } from "@/components/ui/sidebar";
import { FilterMenu, GroupByMenu, LensBar as Bar } from "./lens-bar.tsx";
import { GROUPINGS, type GroupBy as Grouped, type Lens } from "../lenses.ts";

function Shown({ start }: { start: Lens }) {
	const [lens, setLens] = useState(start);
	return (
		<div className="w-64 text-sm">
			<Bar lens={lens} onChange={setLens} />
		</div>
	);
}

const meta = { title: "Components/LensBar", component: Shown, parameters: { layout: "centered" } } satisfies Meta<typeof Shown>;
export default meta;
type Story = StoryObj<typeof meta>;

export const LensBar: Story = { args: { start: "all" } };

export const LensBarPicked: Story = {
	args: { start: "all" },
	play: async ({ canvas, canvasElement, userEvent }) => {
		// Three lenses: Conversations, Projects, Automations.
		await expect(canvas.getAllByRole("tab").map((tab) => tab.getAttribute("aria-label"))).toEqual(["Conversations", "Projects", "Automations"]);
		await userEvent.click(canvas.getByRole("tab", { name: "Projects" }));
		await expect(canvasElement.querySelector("[data-slot=lens-bar]")).toHaveAttribute("data-lens", "projects");
		await userEvent.click(canvas.getByRole("tab", { name: "Projects" }));
		await expect(canvasElement.querySelector("[data-slot=lens-bar]")).toHaveAttribute("data-lens", "projects");
	},
};

function Grouping({ start }: { start: Grouped }) {
	const [by, setBy] = useState<Grouped>(start);
	return (
		<SidebarProvider className="min-h-0 w-64 text-sm">
			<SidebarMenu>
				<SidebarMenuItem className="flex justify-end">
					<GroupByMenu value={by} options={GROUPINGS.all} fallback="time" onChange={setBy} />
				</SidebarMenuItem>
			</SidebarMenu>
		</SidebarProvider>
	);
}

/** How a lens's list is grouped, on its default (here Time, the default for several agents): the button stands as any other. */
export const GroupByMenuDefault: Story = { args: { start: "all" }, render: () => <Grouping start="time" /> };

/** Grouped another way than the default: the button stands active, as a pressed chip does; a pick in its menu changes it. */
export const GroupByPicked: Story = {
	args: { start: "all" },
	render: () => <Grouping start="agent" />,
	play: async ({ canvasElement, userEvent }) => {
		const button = canvasElement.querySelector<HTMLElement>("[data-lens-action=group-by]")!;
		await expect(button).toHaveAttribute("data-active");
		await userEvent.click(button);
		await userEvent.click(await within(document.body).findByRole("menuitemradio", { name: "Time" }));
		await expect(button).toHaveAttribute("data-value", "time");
		await expect(button).not.toHaveAttribute("data-active");
	},
};


const FILTERS = [{ id: "unread", label: "Unread", count: 3 }, { id: "working", label: "Working", count: 1 }, { id: "pinned", label: "Pinned", count: 4 }] as const;
type FilterId = (typeof FILTERS)[number]["id"];

function Filtering({ start }: { start: FilterId[] }) {
	const [on, setOn] = useState<FilterId[]>(start);
	return (
		<SidebarProvider className="min-h-0 w-64 text-sm">
			<SidebarMenu>
				<SidebarMenuItem className="flex justify-end">
					<FilterMenu filters={FILTERS} on={on} onChange={(id, to) => setOn((was) => (to ? [...was, id] : was.filter((x) => x !== id)))} onClear={() => setOn([])} />
				</SidebarMenuItem>
			</SidebarMenu>
		</SidebarProvider>
	);
}

/** The Filter menu with nothing on: the button stands as any other; open, each filter with how many it keeps, no Clear filters. */
export const FilterMenuNone: Story = {
	args: { start: "all" },
	render: () => <Filtering start={[]} />,
	play: async ({ canvasElement, userEvent }) => {
		const button = canvasElement.querySelector<HTMLElement>("[data-lens-action=filter]")!;
		await expect(button).not.toHaveAttribute("data-active");
		await userEvent.click(button);
		await expect((await within(document.body).findAllByRole("menuitemcheckbox")).map((x) => x.textContent)).toEqual(["Unread3", "Working1", "Pinned4"]);
		await expect(document.querySelector("[data-lens-action=clear-filters]")).toBeNull();
	},
};

/** Two filters on: the button stands active and says 2; Clear filters turns them off. */
export const FilterMenuOn: Story = {
	args: { start: "all" },
	render: () => <Filtering start={["unread", "pinned"]} />,
	play: async ({ canvasElement, userEvent }) => {
		const button = canvasElement.querySelector<HTMLElement>("[data-lens-action=filter]")!;
		await expect(button).toHaveAttribute("data-active");
		await expect(button.querySelector("[data-slot=filter-count]")).toHaveTextContent("2");
		await userEvent.click(button);
		await userEvent.click(await within(document.body).findByRole("menuitem", { name: "Clear filters" }));
		await expect(button).not.toHaveAttribute("data-active");
	},
};
