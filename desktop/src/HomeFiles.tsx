// The Files tab: pine's home as a folder tree on the left and the file chosen in it on the right, to look at
// and never to change (`GET /home/tree`, `/home/file`). A file that holds a secret (`homeSecret` in
// src/workspace-view.ts: `.env`, sign-ins, keys) is listed with a lock and its text never reaches the page.
import { ChevronLeftIcon, ExternalLinkIcon, FileIcon, FolderIcon, LockIcon, RotateCwIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Tree, TreeGroup, TreeItem, TreeItemLabel } from "@ui-sdk/react/tree";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sidebar as SidebarRoot, SidebarContent, SidebarHeader, SidebarProvider } from "@/components/ui/sidebar";
import { HoverTooltip } from "@/components/hover-tooltip";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { FileIcon as FileKind } from "@/components/file-icon";
import { cn } from "@/lib/utils";
import { api } from "./api.ts";
import { bridge } from "./bridge.ts";
import { DirRow, LinesSkeleton, PathCrumbs, SUB } from "./CodePanel.tsx";
import { Editor } from "./Editor.tsx";
import { SHOW_IN } from "./FileActions.tsx";
import { rowClass, TREE_ITEM } from "./lists.tsx";
import { store, useModel } from "./model.ts";
import { size, tilde } from "./text.ts";
import { useLoad } from "./use-load.ts";

type HomeEntry = { name: string; dir: boolean; size: number; secret?: true };

/** What the tree has read and shows: kept while the window is open, so that closing the tab and opening it again finds it as it was. */
const home = { open: new Set<string>(), dirs: new Map<string, HomeEntry[]>(), failed: new Map<string, string>(), file: undefined as string | undefined };

const indentOf = (depth: number) => ({ paddingLeft: `calc(var(--spacing) * ${2.5 + depth * 3.5})` });

/** A folder's rows, read when it opens; `onLoad` redraws the tree around once they are read. */
function HomeDir({ dir, depth, tick, onLoad }: { dir: string; depth: number; tick: number; onLoad: () => void }) {
	const read = useLoad(() => api.homeTree(dir), [dir, tick]);
	useEffect(() => {
		if (read.loading) return;
		if (read.data) home.dirs.set(dir, read.data.entries), home.failed.delete(dir);
		else home.failed.set(dir, read.error ?? ""), home.dirs.delete(dir);
		onLoad();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [read.loading, read.data, read.error]);
	const failed = home.failed.get(dir);
	if (failed !== undefined) return dir ? <p className="py-2.5 pr-3 text-sm wrap-anywhere text-faint select-text" style={indentOf(depth)}>{failed}</p> : null;
	const entries = home.dirs.get(dir);
	if (!entries) return <>{Array.from({ length: dir ? 2 : 8 }, (_, i) => <DirRow key={i} depth={depth} skeleton />)}</>;
	return (
		<>
			{entries.map((e) => {
				const full = dir ? `${dir}/${e.name}` : e.name;
				const open = home.open.has(full);
				return (
					<TreeItem key={full} value={full} label={e.name} branch={e.dir} className={TREE_ITEM} data-path={full} data-secret={e.secret || undefined}>
						{e.secret && !e.dir ? (
							// A file that holds a secret: its name and a lock where its size would be.
							<TreeItemLabel className={rowClass(home.file === full)} style={indentOf(depth)}>
								<span className="w-3.5 flex-none" />
								<FileKind name={e.name} />
								<span className="min-w-0 flex-1 truncate text-muted-foreground">{e.name}</span>
								<LockIcon className="size-3.5 shrink-0 text-faint" aria-label="Holds secrets" />
							</TreeItemLabel>
						) : (
							<DirRow name={e.name} dir={e.dir} size={e.size} depth={depth} open={open} active={home.file === full} />
						)}
						{e.dir ? <TreeGroup>{open ? <HomeDir dir={full} depth={depth + 1} tick={tick} onLoad={onLoad} /> : null}</TreeGroup> : null}
					</TreeItem>
				);
			})}
		</>
	);
}

/** The file chosen in the tree, read-only: text in the editor, or what it is when it has no text to show. */
function HomeFile({ file, root, back }: { file: string; root?: string; back?: () => void }) {
	const read = useLoad(() => api.homeFile(file), [file]);
	const s = store;
	const reveal = SHOW_IN[s.platform] ?? SHOW_IN.darwin;
	const data = read.data;
	return (
		<div className="flex min-h-0 min-w-0 flex-1 flex-col" data-slot="home-file" data-path={file}>
			<div className={SUB}>
				{back ? <HoverTooltip><TooltipTrigger render={<Button variant="ghost" size="icon-xs" className="@2xl/files:hidden" onClick={back} data-action="back" aria-label="Back to the files"><ChevronLeftIcon /></Button>} /><TooltipContent>Back to the files</TooltipContent></HoverTooltip> : null}
				<PathCrumbs path={file} />
				{data?.truncated ? <Badge variant="outline">only the start is shown</Badge> : null}
				{data && !data.secret && !data.binary ? <Badge variant="outline">read-only</Badge> : null}
				{root && !s.remote ? <HoverTooltip><TooltipTrigger render={<Button variant="ghost" size="icon-xs" onClick={() => void bridge.reveal(`${root}/${file}`)} aria-label={reveal}><ExternalLinkIcon /></Button>} /><TooltipContent>{reveal}</TooltipContent></HoverTooltip> : null}
			</div>
			{data && !data.secret && !data.binary && data.text !== undefined ? (
				// The editor scrolls itself (CodeMirror draws only the lines in view): around it nothing scrolls.
				<div className="flex min-h-0 flex-1 flex-col">
					<Editor file={file} text={data.text} readOnly />
				</div>
			) : (
				<ScrollArea className="flex min-h-0 flex-1 flex-col *:data-[slot=scroll-area-viewport]:scroll-fade">
					<div className="flex min-h-full flex-col">
						{read.error ? (
							<Empty><EmptyHeader><EmptyMedia variant="icon"><FileIcon /></EmptyMedia><EmptyTitle>Could not show this file</EmptyTitle><EmptyDescription>{read.error}</EmptyDescription></EmptyHeader></Empty>
						) : !data ? (
							<LinesSkeleton rows={12} />
						) : data.secret ? (
							<Empty data-slot="home-secret"><EmptyHeader><EmptyMedia variant="icon"><LockIcon /></EmptyMedia><EmptyTitle>This file holds secrets</EmptyTitle><EmptyDescription>Keys, tokens and sign-ins are not shown in the app. Change them in Settings, or open the file in an editor of your own.</EmptyDescription></EmptyHeader></Empty>
						) : (
							<Empty><EmptyHeader><EmptyMedia variant="icon"><FileIcon /></EmptyMedia><EmptyTitle>A binary file</EmptyTitle><EmptyDescription>{size(data.size)}. It is not shown as text.</EmptyDescription></EmptyHeader></Empty>
						)}
					</div>
				</ScrollArea>
			)}
		</div>
	);
}

/**
 * pine's home, to look through: the tree in a stock side bar beside the file chosen in it, as the Manual lays out
 * its chapters. Where the tab is narrow it shows one of the two, the file with a way back to the tree.
 */
export function HomeFiles() {
	const s = useModel(store);
	const [, redrawn] = useState(0);
	const redraw = () => redrawn((n) => n + 1);
	const [tick, setTick] = useState(0);
	const root = s.service.status === "ready" ? s.service.home : undefined;
	const pick = (file: string) => ((home.file = file), redraw());
	const isDir = (full: string) => {
		const at = full.lastIndexOf("/");
		return Boolean(home.dirs.get(at > 0 ? full.slice(0, at) : "")?.find((e) => e.name === full.slice(at + 1))?.dir);
	};
	const toggle = (full: string) => (home.open.has(full) ? home.open.delete(full) : home.open.add(full), redraw());
	const entries = home.dirs.get("");
	const failed = home.failed.get("");
	const file = home.file;
	return (
		<div data-slot="home-files" className="@container/files flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-xl border bg-background text-sm">
			<SidebarProvider open className="min-h-0 w-full min-w-0 flex-1">
				<SidebarRoot collapsible="none" className={cn("w-full flex-none bg-transparent @2xl/files:flex @2xl/files:w-72 @2xl/files:border-r", file && "hidden")}>
					<SidebarHeader className={cn(SUB, "flex-row")}>
						<FolderIcon className="shrink-0" />
						<span className="min-w-0 flex-1 truncate font-mono" title={root}>{root ? tilde(root) : "pine's home"}</span>
						<HoverTooltip><TooltipTrigger render={<Button variant="ghost" size="icon-xs" data-action="reload" aria-label="Read the folders again" onClick={() => (home.dirs.clear(), home.failed.clear(), setTick((n) => n + 1))}><RotateCwIcon /></Button>} /><TooltipContent>Read the folders again</TooltipContent></HoverTooltip>
					</SidebarHeader>
					<SidebarContent>
						<ScrollArea className="flex min-h-0 flex-1 flex-col *:data-[slot=scroll-area-viewport]:scroll-fade">
							<div className="flex flex-col py-1">
								{failed ? <Empty><EmptyHeader><EmptyMedia variant="icon"><FolderIcon /></EmptyMedia><EmptyTitle>Could not read pine's home</EmptyTitle><EmptyDescription>{failed}</EmptyDescription></EmptyHeader></Empty> : null}
								{entries && !entries.length ? <Empty><EmptyHeader><EmptyMedia variant="icon"><FolderIcon /></EmptyMedia><EmptyTitle>pine's home is empty</EmptyTitle></EmptyHeader></Empty> : null}
								<Tree
									aria-label="Files in pine's home"
									className="outline-none"
									value={file ?? null}
									onValueChange={(v: unknown) => {
										const at = Array.isArray(v) ? v[0] : v;
										if (typeof at === "string" && !isDir(at)) pick(at);
									}}
									expanded={[...home.open]}
									onExpandedChange={(open) => ((home.open = new Set(open)), redraw())}
									expandOnPress={false}
									onAction={(full) => (isDir(full) ? toggle(full) : pick(full))}
								>
									<HomeDir dir="" depth={0} tick={tick} onLoad={redraw} />
								</Tree>
							</div>
						</ScrollArea>
					</SidebarContent>
				</SidebarRoot>
				{file ? (
					<HomeFile key={`${file}:${tick}`} file={file} root={root} back={() => ((home.file = undefined), redraw())} />
				) : (
					<Empty className="hidden @2xl/files:flex">
						<EmptyHeader>
							<EmptyMedia variant="icon"><FileIcon /></EmptyMedia>
							<EmptyTitle>Pick a file</EmptyTitle>
							<EmptyDescription>pine's home holds its settings, your agents and their workspaces, themes, views and skills. Files are shown here as they are; nothing here changes them.</EmptyDescription>
						</EmptyHeader>
					</Empty>
				)}
			</SidebarProvider>
		</div>
	);
}
