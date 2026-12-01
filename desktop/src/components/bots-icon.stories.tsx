import type { Meta, StoryObj } from "@storybook/react-vite";
import { BotIcon, UsersIcon } from "lucide-react";
import { BotsIcon as Bots } from "./bots-icon.tsx";

/** Several agents, at the sizes the page draws icons, beside lucide's bot and users for their weight. */
function Sizes() {
	return (
		<div className="flex flex-col gap-4 text-sm">
			{[16, 20, 24].map((size) => (
				<div key={size} data-size={size} className="flex items-center gap-4">
					<Bots size={size} data-slot="bots-icon" />
					<BotIcon size={size} className="text-muted-foreground" />
					<UsersIcon size={size} className="text-muted-foreground" />
					<span className="text-muted-foreground tabular-nums">{size}px</span>
				</div>
			))}
		</div>
	);
}

const meta = { title: "Components/BotsIcon", component: Sizes, parameters: { layout: "centered" } } satisfies Meta<typeof Sizes>;
export default meta;
type Story = StoryObj<typeof meta>;

export const BotsIcon: Story = {};
