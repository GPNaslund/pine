import type { ComponentType } from "react";
import type { Lens } from "../lenses.ts";
import { AllAdd, AllBody, AllHeader, AllView } from "./all.tsx";
import { AutomationsAdd, AutomationsBody, AutomationsHeader, AutomationsView } from "./automations.tsx";
import { ProjectsAdd, ProjectsBody, ProjectsHeader, ProjectsView } from "./projects.tsx";

export interface LensView {
	/** What stands under the lens bar: the agent picker. */
	Header: ComponentType;
	Add: ComponentType;
	Body: ComponentType;
	/** What ends the lens's toolbar: how its list is filtered and grouped. */
	View: ComponentType;
}

export const LENS_VIEW: Record<Lens, LensView> = {
	all: { Header: AllHeader, Add: AllAdd, Body: AllBody, View: AllView },
	projects: { Header: ProjectsHeader, Add: ProjectsAdd, Body: ProjectsBody, View: ProjectsView },
	automations: { Header: AutomationsHeader, Add: AutomationsAdd, Body: AutomationsBody, View: AutomationsView },
};

export { AgentConversations } from "./groups.tsx";
export { ActivityRow, ConversationRow, Title } from "./rows.tsx";
