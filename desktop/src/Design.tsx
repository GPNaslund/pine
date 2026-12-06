// The interactive Design pane: renders plain HTML/CSS designs from the conversation's folder inside
// a sandboxed opaque-origin iframe (`design.html`, `sandbox="allow-scripts"` only, strict DESIGN_CSP),
// provides visual element selection, inline text editing, drag-resize, CSS property/token direct
// editing (written back surgically through pine's sandboxed owner-write endpoint), DOM layer tree,
// numbered annotation pins, and live sync to the daemon so the agent always knows what is open,
// selected, and pinned.
import {
	AlignCenterIcon,
	AlignLeftIcon,
	AlignRightIcon,
	ArrowDownIcon,
	ArrowUpIcon,
	CodeXmlIcon,
	CopyIcon,
	DownloadIcon,
	EllipsisIcon,
	EyeIcon,
	FilePlus2Icon,
	FolderOpenIcon,
	LayersIcon,
	MessageSquarePlusIcon,
	MousePointer2Icon,
	PaletteIcon,
	PanelRightIcon,
	PencilIcon,
	PlusIcon,
	Redo2Icon,
	RotateCwIcon,
	SendIcon,
	SlidersHorizontalIcon,
	SparklesIcon,
	Trash2Icon,
	Undo2Icon,
	UploadIcon,
	XIcon,
	ZoomInIcon,
	ZoomOutIcon,
} from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useMediaQuery } from "usehooks-ts";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScrollArea } from "@/components/ui/scroll-area";
import { ScrollContent } from "@/components/scroll-content";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { HoverTooltip } from "@/components/hover-tooltip";
import { SideSheet } from "@/components/side-sheet";
import { cn } from "@/lib/utils";
import {
	blankDesignHtml,
	DESIGN_PRESETS,
	type DesignPatchOp,
	type DesignPin,
	type DesignPreset,
	type DesignSelection,
	extractArtboardMeta,
	extractTokens,
	type HtmlNode,
	instrumentHtml,
	parseHtmlSource,
	patchHtml,
	selectorOf,
} from "../../src/design.ts";
import { api } from "./api.ts";
import { DISK, ROOM, store, type Tab, useModel } from "./model.ts";
import { errText, tilde } from "./text.ts";

type ToolMode = "select" | "annotate" | "preview";
type InspectorTab = "style" | "layers" | "tokens" | "notes";

interface PendingPin {
	x: number;
	y: number;
	selection: DesignSelection;
}

const DISPLAY_ITEMS = [
	{ label: "Default", value: "" },
	{ label: "Block", value: "block" },
	{ label: "Flex", value: "flex" },
	{ label: "Inline Flex", value: "inline-flex" },
	{ label: "Grid", value: "grid" },
	{ label: "Inline Block", value: "inline-block" },
	{ label: "None", value: "none" },
];

const WEIGHT_ITEMS = [
	{ label: "Default", value: "" },
	{ label: "300 Light", value: "300" },
	{ label: "400 Regular", value: "400" },
	{ label: "500 Medium", value: "500" },
	{ label: "600 Semibold", value: "600" },
	{ label: "700 Bold", value: "700" },
	{ label: "800 Extrabold", value: "800" },
];

const isHexColor = (v: string | undefined): boolean => Boolean(v && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(v.trim()));

function normalizeHex(v: string | undefined): string {
	const s = (v ?? "").trim();
	if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase();
	if (/^#[0-9a-f]{3}$/i.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`.toLowerCase();
	return "#000000";
}

function ColorInput({ label, value, onCommit }: { label: string; value: string; onCommit: (v: string) => void }) {
	const [draft, setDraft] = useState(value);
	useEffect(() => setDraft(value), [value]);
	return (
		<div className="flex flex-col gap-1">
			<Label className="text-xs text-muted-foreground">{label}</Label>
			<div className="flex items-center gap-1.5">
				<input
					type="color"
					aria-label={label}
					className="size-7 shrink-0 cursor-pointer rounded border border-input bg-transparent p-0.5"
					value={isHexColor(draft) ? normalizeHex(draft) : "#000000"}
					onChange={(e) => {
						setDraft(e.target.value);
						onCommit(e.target.value);
					}}
				/>
				<Input
					value={draft}
					placeholder="#000000"
					className="h-7 min-w-0 flex-1 font-mono text-xs"
					onChange={(e) => setDraft(e.target.value)}
					onBlur={() => draft !== value && onCommit(draft.trim())}
					onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), onCommit(draft.trim()))}
				/>
			</div>
		</div>
	);
}

function PropInput({ label, value, placeholder, onCommit }: { label: string; value: string; placeholder?: string; onCommit: (v: string) => void }) {
	const [draft, setDraft] = useState(value);
	useEffect(() => setDraft(value), [value]);
	return (
		<div className="flex flex-col gap-1">
			<Label className="text-xs text-muted-foreground">{label}</Label>
			<Input
				value={draft}
				placeholder={placeholder}
				className="h-7 font-mono text-xs"
				onChange={(e) => setDraft(e.target.value)}
				onBlur={() => draft !== value && onCommit(draft.trim())}
				onKeyDown={(e) => e.key === "Enter" && (e.currentTarget.blur(), onCommit(draft.trim()))}
			/>
		</div>
	);
}

/** Recursive DOM layer row for the Layers tab (memoized so canvas interactions never re-walk the DOM tree). */
const LayerRows = memo(function LayerRows({
	nodes,
	depth,
	selectedId,
	onPick,
}: {
	nodes: HtmlNode[];
	depth: number;
	selectedId?: string;
	onPick: (node: HtmlNode) => void;
}) {
	return (
		<>
			{nodes.map((node) => {
				if (node.tag === "head" || node.tag === "script" || node.tag === "style" || node.tag === "meta" || node.tag === "link" || node.tag === "title") return null;
				if (node.tag === "html") return <LayerRows key={node.nodeId} nodes={node.children} depth={depth} selectedId={selectedId} onPick={onPick} />;
				const id = node.attrs.find((a) => a.name === "id")?.value;
				const cls = node.attrs.find((a) => a.name === "class")?.value.trim().split(/\s+/)[0];
				const active = node.nodeId === selectedId;
				return (
					<div key={node.nodeId}>
						<button
							type="button"
							data-layer-id={node.nodeId}
							onClick={() => onPick(node)}
							style={{ paddingLeft: `${8 + depth * 12}px` }}
							className={cn(
								"flex w-full items-center gap-1.5 rounded-md py-1 pr-2 text-left text-xs transition-colors hover:bg-accent",
								active && "bg-primary/12 text-foreground font-medium",
							)}
						>
							<span className="shrink-0 font-mono text-primary">&lt;{node.tag}&gt;</span>
							{id ? <span className="shrink-0 font-mono text-muted-foreground">#{id}</span> : cls ? <span className="shrink-0 font-mono text-muted-foreground">.{cls}</span> : null}
							{node.textPreview ? <span className="min-w-0 flex-1 truncate text-muted-foreground">{node.textPreview}</span> : <span className="min-w-0 flex-1" />}
							<span className="shrink-0 font-mono text-[10px] text-muted-foreground/70">L{node.lineStart}</span>
						</button>
						{node.children.length ? <LayerRows nodes={node.children} depth={depth + 1} selectedId={selectedId} onPick={onPick} /> : null}
					</div>
				);
			})}
		</>
	);
});

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 4;

interface BoxRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

interface OverlayBox {
	nodeId: string;
	rect: BoxRect;
	label: string;
}

const normalizeWheel = (delta: number, deltaMode: number): number => (deltaMode === 1 ? delta * 16 : deltaMode === 2 ? delta * 100 : delta);

const basenameOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const dirnameOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

function sameAssets(
	a: Record<string, { mime: string; data: string }>,
	b: Record<string, { mime: string; data: string }>,
): boolean {
	const ka = Object.keys(a);
	const kb = Object.keys(b);
	if (ka.length !== kb.length) return false;
	for (const k of ka) {
		const va = a[k];
		const vb = b[k];
		if (!vb || va.mime !== vb.mime || va.data !== vb.data) return false;
	}
	return true;
}

export function DesignPanel({ tab }: { tab: Tab }) {
	useModel(tab);
	useModel(store);
	useModel(DISK);

	const sheet = !useMediaQuery(ROOM);
	const frameRef = useRef<HTMLIFrameElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);
	const stageRef = useRef<HTMLDivElement>(null);
	const labelRef = useRef<HTMLDivElement>(null);
	const zoomReadoutRef = useRef<HTMLButtonElement>(null);
	const hoverBoxRef = useRef<HTMLDivElement>(null);
	const hoverTagRef = useRef<HTMLDivElement>(null);
	const selectBoxRef = useRef<HTMLDivElement>(null);
	const selectTagRef = useRef<HTMLDivElement>(null);
	const pinElsRef = useRef<Map<string, HTMLButtonElement>>(new Map());

	const [canvasEl, setCanvasEl] = useState<HTMLDivElement | null>(null);
	const canvasRef = useRef<HTMLDivElement | null>(null);
	canvasRef.current = canvasEl;
	const [frameBootSeq, setFrameBootSeq] = useState(0);
	const frameReady = frameBootSeq > 0;

	// Discovered HTML files in the conversation folder + active file content & assets.
	const [discovered, setDiscovered] = useState<string[]>([]);
	const [loadingList, setLoadingList] = useState(true);
	const [bundle, setBundle] = useState<{ file: string; html: string; assets: Record<string, { mime: string; data: string }> }>();
	const [loadingBundle, setLoadingBundle] = useState(false);
	const [loadError, setLoadError] = useState<string>();

	// Tool, inspector, undo/redo, pin popover, file-management dialogs.
	const [mode, setMode] = useState<ToolMode>("select");
	const [inspectorOpen, setInspectorOpen] = useState(true);
	const [inspectorTab, setInspectorTab] = useState<InspectorTab>("style");
	const [inlineEditing, setInlineEditing] = useState(false);
	const [spaceHeld, setSpaceHeld] = useState(false);
	const [draggingPan, setDraggingPan] = useState(false);
	const [droppingFile, setDroppingFile] = useState(false);
	const [deletingFile, setDeletingFile] = useState<string>();
	const [contentHeight, setContentHeight] = useState(900);
	const [history, setHistory] = useState<{ past: string[]; future: string[] }>({ past: [], future: [] });
	const [pendingPin, setPendingPin] = useState<PendingPin>();
	const [pinDraft, setPinDraft] = useState("");
	const [quickNote, setQuickNote] = useState("");
	const [saving, setSaving] = useState(false);

	// Imperative camera & 1× screen-space overlay state — updated in requestAnimationFrame with
	// ZERO React re-renders during pan, pinch-zoom, hover, or drag-resize.
	const cameraRef = useRef({ x: 24, y: 44, zoom: 1 });
	const hoverOverlayRef = useRef<OverlayBox | null>(null);
	const selectOverlayRef = useRef<OverlayBox | null>(null);
	const pinRectsRef = useRef<Record<string, BoxRect>>({});
	const rafRef = useRef<number | undefined>(undefined);
	const hoverRafRef = useRef<number | undefined>(undefined);
	const pendingHoverPtRef = useRef<{ x: number; y: number } | null>(null);

	// Ref tracking our latest saved HTML so our own writes don't trigger redundant reloads or wipe undo history.
	const lastWrittenRef = useRef<{ file: string; html: string } | undefined>(undefined);
	const activeFileRef = useRef<string | undefined>(undefined);
	const modeRef = useRef<ToolMode>(mode);
	modeRef.current = mode;

	const allFiles = useMemo(() => {
		const merged = [...tab.design.files, ...discovered];
		return [...new Set(merged)];
	}, [tab.design.files, discovered]);

	const activeFile = tab.design.activeFile && allFiles.includes(tab.design.activeFile) ? tab.design.activeFile : (tab.design.activeFile ?? allFiles[0]);
	activeFileRef.current = activeFile;

	const preset: DesignPreset = tab.design.preset ?? "auto";
	const selection = tab.design.selection?.file === activeFile ? tab.design.selection : undefined;
	const filePins = useMemo(() => tab.design.pins.filter((p) => p.file === activeFile), [tab.design.pins, activeFile]);
	const filePinsRef = useRef(filePins);
	filePinsRef.current = filePins;
	const selectionRef = useRef(selection);
	selectionRef.current = selection;

	const folderLabel = tab.folder ? tilde(tab.folder) : `${tab.agent} workspace`;

	const parsed = useMemo(() => (bundle ? parseHtmlSource(bundle.html) : undefined), [bundle]);
	const tokens = useMemo(() => (bundle ? extractTokens(bundle.html) : []), [bundle]);
	const meta = useMemo(() => (bundle ? extractArtboardMeta(bundle.html) : {}), [bundle]);

	// Compute artboard dimensions based on chosen preset or `<meta name="pine-artboard">`.
	const artboardSize = useMemo(() => {
		const chosen = DESIGN_PRESETS.find((p) => p.id === preset);
		if (chosen?.width && chosen?.height) return { width: chosen.width, height: chosen.height, fixed: true };
		if (meta.width && meta.height) return { width: meta.width, height: meta.height, fixed: true };
		return { width: 1024, height: Math.max(680, contentHeight), fixed: false };
	}, [preset, meta.width, meta.height, contentHeight]);
	const artboardSizeRef = useRef(artboardSize);
	artboardSizeRef.current = artboardSize;

	// Paint the artboard stage + all crisp 1× screen-space overlays in one GPU-composited frame.
	const paintCamera = useCallback(() => {
		rafRef.current = undefined;
		const { x, y, zoom } = cameraRef.current;
		const size = artboardSizeRef.current;
		if (stageRef.current) {
			stageRef.current.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${zoom})`;
		}
		if (labelRef.current) {
			labelRef.current.style.transform = `translate3d(${x}px, ${y}px, 0)`;
			labelRef.current.style.width = `${Math.max(140, Math.round(size.width * zoom))}px`;
		}
		if (zoomReadoutRef.current) {
			const txt = `${Math.round(zoom * 100)}%`;
			if (zoomReadoutRef.current.textContent !== txt) zoomReadoutRef.current.textContent = txt;
		}
		const showOverlays = modeRef.current !== "preview";
		const placeScreenBox = (box: HTMLDivElement | null, tag: HTMLDivElement | null, data: OverlayBox | null, hide: boolean) => {
			if (!box) return;
			if (!data || hide || (data.rect.width <= 0 && data.rect.height <= 0)) {
				box.style.display = "none";
				return;
			}
			const sx = x + data.rect.x * zoom;
			const sy = y + data.rect.y * zoom;
			const sw = Math.max(1, data.rect.width * zoom);
			const sh = Math.max(1, data.rect.height * zoom);
			box.style.display = "block";
			box.style.transform = `translate3d(${sx}px, ${sy}px, 0)`;
			box.style.width = `${sw}px`;
			box.style.height = `${sh}px`;
			if (tag) {
				if (tag.textContent !== data.label) tag.textContent = data.label;
				tag.style.top = sy < 28 ? `${sh + 4}px` : "-22px";
			}
		};
		const sel = selectOverlayRef.current;
		const hov = hoverOverlayRef.current;
		placeScreenBox(selectBoxRef.current, selectTagRef.current, sel, !showOverlays || inlineEditing);
		placeScreenBox(hoverBoxRef.current, hoverTagRef.current, hov && hov.nodeId !== sel?.nodeId ? hov : null, !showOverlays || inlineEditing);

		// Position 1× screen-space numbered annotation pins.
		const rects = pinRectsRef.current;
		for (const pin of filePinsRef.current) {
			const btn = pinElsRef.current.get(pin.id);
			if (!btn) continue;
			if (!showOverlays) {
				btn.style.display = "none";
				continue;
			}
			const elRect = pin.nodeId ? rects[pin.nodeId] : undefined;
			const ax = elRect ? elRect.x + elRect.width - 4 : pin.x;
			const ay = elRect ? elRect.y + 4 : pin.y;
			btn.style.display = "flex";
			btn.style.transform = `translate3d(${x + ax * zoom}px, ${y + ay * zoom}px, 0) translate(-50%, -50%)`;
		}
	}, [inlineEditing]);

	const schedulePaint = useCallback(() => {
		if (rafRef.current === undefined) {
			rafRef.current = requestAnimationFrame(paintCamera);
		}
	}, [paintCamera]);

	useEffect(() => () => {
		if (rafRef.current !== undefined) cancelAnimationFrame(rafRef.current);
		if (hoverRafRef.current !== undefined) cancelAnimationFrame(hoverRafRef.current);
	}, []);

	// Re-apply imperative DOM transforms right after mount/re-render when canvas/pins/mode change.
	useLayoutEffect(() => {
		paintCamera();
	}, [canvasEl, bundle?.file, artboardSize.width, artboardSize.height, mode, inlineEditing, filePins, paintCamera]);

	// Keep selectOverlayRef synced when selection is cleared from outside (e.g. Escape/Delete).
	useEffect(() => {
		if (!selection) {
			selectOverlayRef.current = null;
			schedulePaint();
		}
	}, [selection, schedulePaint]);

	// Discover HTML design files in the conversation's folder.
	const refreshList = useCallback(async () => {
		setLoadingList(true);
		try {
			const res = await api.designList(tab.agent, tab.session);
			setDiscovered(res.files);
			if (tab.design.activeFile && !res.files.includes(tab.design.activeFile) && res.files.length) {
				void store.updateDesign(tab, { open: true, files: res.files, activeFile: res.files[0], selection: null });
			} else if (!tab.design.activeFile && res.files.length) {
				void store.updateDesign(tab, { open: true, files: res.files, activeFile: res.files[0] });
			}
		} catch {
			// folder may be empty or unavailable
		} finally {
			setLoadingList(false);
		}
	}, [tab]);

	useEffect(() => {
		void refreshList();
	}, [refreshList, tab.codeTick, tab.folder, store.diskTick]);

	// Load active HTML file + local relative assets bundle (skip state update when unchanged to prevent flicker).
	const loadBundle = useCallback(
		async (file: string, resetHistory = false) => {
			if (resetHistory) setLoadingBundle(true);
			setLoadError(undefined);
			try {
				const next = await api.designBundle(tab.agent, tab.session, file);
				const isOwnWrite = lastWrittenRef.current?.file === file && lastWrittenRef.current.html === next.html;
				setBundle((prev) => {
					if (prev && prev.file === next.file && prev.html === next.html && sameAssets(prev.assets, next.assets)) {
						return prev;
					}
					return next;
				});
				if (resetHistory && !isOwnWrite) setHistory({ past: [], future: [] });
			} catch (e) {
				setLoadError(errText(e));
				setBundle(undefined);
			} finally {
				if (resetHistory) setLoadingBundle(false);
			}
		},
		[tab.agent, tab.session],
	);

	useEffect(() => {
		if (!activeFile) {
			setBundle(undefined);
			selectOverlayRef.current = null;
			hoverOverlayRef.current = null;
			return;
		}
		void loadBundle(activeFile, true);
	}, [activeFile, tab.folder, loadBundle]);

	// Hot-reload when the agent modifies files on disk (`tab.codeTick` / `store.diskTick`).
	useEffect(() => {
		if (!activeFile) return;
		void loadBundle(activeFile, false);
	}, [tab.codeTick, store.diskTick, activeFile, loadBundle]);

	// Build instrumented HTML (with `data-pine-id` and `pine-asset://` placeholders for blob rewriting).
	const instrumented = useMemo(() => {
		if (!bundle) return undefined;
		const assetPlaceholders: Record<string, string> = {};
		for (const rel of Object.keys(bundle.assets)) assetPlaceholders[rel] = `pine-asset://${rel}`;
		return instrumentHtml(bundle.html, { baseFile: bundle.file, assetMap: assetPlaceholders, stripScripts: true });
	}, [bundle]);

	// Push rendered document to sandboxed iframe whenever frame boots or bundle changes.
	useEffect(() => {
		if (!frameBootSeq || !instrumented || !bundle) return;
		const win = frameRef.current?.contentWindow;
		if (!win) return;
		win.postMessage(
			{
				type: "render",
				file: bundle.file,
				html: instrumented.html,
				assets: bundle.assets,
				selectedId: selectionRef.current?.nodeId,
				mode: modeRef.current,
				pinNodeIds: filePinsRef.current.map((p) => p.nodeId).filter((id): id is string => Boolean(id)),
			},
			"*",
		);
	}, [frameBootSeq, instrumented, bundle]);

	// Sync mode changes without re-rendering DOM.
	useEffect(() => {
		if (!frameReady) return;
		frameRef.current?.contentWindow?.postMessage({ type: "mode", mode }, "*");
		if (mode === "preview") {
			hoverOverlayRef.current = null;
			setInlineEditing(false);
		}
		schedulePaint();
	}, [frameReady, mode, schedulePaint]);

	// Re-measure pin anchor elements whenever pins change.
	useEffect(() => {
		if (!frameReady) return;
		const ids = filePins.map((p) => p.nodeId).filter((id): id is string => Boolean(id));
		frameRef.current?.contentWindow?.postMessage({ type: "measure", selectedId: selection?.nodeId, pinNodeIds: ids }, "*");
	}, [frameReady, filePins, selection?.nodeId]);

	// Jump to & pulse an element when clicked in Composer chips or Notes tab.
	useEffect(() => {
		const focus = tab.designFocus;
		if (!focus || !frameReady) return;
		if (focus.file && focus.file !== activeFile) return;
		if (focus.nodeId) {
			frameRef.current?.contentWindow?.postMessage({ type: "select", nodeId: focus.nodeId, scroll: true }, "*");
		}
	}, [tab.designFocus?.seq, frameReady, activeFile]);

	// Persist a patched HTML string directly to disk through pine's sandboxed owner-write path.
	const commitHtml = useCallback(
		async (nextHtml: string, pushUndo = true) => {
			if (!bundle || nextHtml === bundle.html) return;
			const prevHtml = bundle.html;
			if (pushUndo) {
				setHistory((h) => ({ past: [...h.past.slice(-39), prevHtml], future: [] }));
			}
			lastWrittenRef.current = { file: bundle.file, html: nextHtml };
			setBundle((b) => (b ? { ...b, html: nextHtml } : b));
			setSaving(true);
			try {
				await api.writeFile(tab.agent, tab.session, bundle.file, nextHtml);
				tab.codeTick++;
				tab.touch();
			} catch (e) {
				store.flash(`Could not save design edit: ${errText(e)}`, "bad");
				setBundle((b) => (b ? { ...b, html: prevHtml } : b));
			} finally {
				setSaving(false);
			}
		},
		[bundle, tab],
	);

	const applyPatch = useCallback(
		(op: DesignPatchOp) => {
			if (!bundle) return;
			const res = patchHtml(bundle.html, op);
			if (!res.changed) return;
			if (op.op === "delete") {
				void store.updateDesign(tab, { selection: null });
			}
			void commitHtml(res.html, true);
		},
		[bundle, commitHtml, tab],
	);

	const undo = useCallback(() => {
		if (!bundle || !history.past.length) return;
		const prev = history.past[history.past.length - 1];
		setHistory((h) => ({ past: h.past.slice(0, -1), future: [bundle.html, ...h.future.slice(0, 39)] }));
		void commitHtml(prev, false);
	}, [bundle, history.past, commitHtml]);

	const redo = useCallback(() => {
		if (!bundle || !history.future.length) return;
		const next = history.future[0];
		setHistory((h) => ({ past: [...h.past.slice(-39), bundle.html], future: h.future.slice(1) }));
		void commitHtml(next, false);
	}, [bundle, history.future, commitHtml]);

	// Camera helpers: pure imperative mutations painted in a single rAF — zero React re-renders during gestures.
	const setCamera = useCallback(
		(nextZoom: number, nextPan: { x: number; y: number }) => {
			cameraRef.current = {
				x: nextPan.x,
				y: nextPan.y,
				zoom: Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom)),
			};
			schedulePaint();
		},
		[schedulePaint],
	);

	const panBy = useCallback(
		(dx: number, dy: number) => {
			const c = cameraRef.current;
			cameraRef.current = { x: c.x + dx, y: c.y + dy, zoom: c.zoom };
			schedulePaint();
		},
		[schedulePaint],
	);

	const zoomByFactor = useCallback(
		(factor: number, focal: { x: number; y: number; space: "viewport" | "artboard" }) => {
			const c = cameraRef.current;
			const nextZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, c.zoom * factor));
			if (Math.abs(nextZ - c.zoom) < 1e-5) return;
			const nextPan =
				focal.space === "artboard"
					? { x: c.x + focal.x * (c.zoom - nextZ), y: c.y + focal.y * (c.zoom - nextZ) }
					: { x: focal.x - (focal.x - c.x) * (nextZ / c.zoom), y: focal.y - (focal.y - c.y) * (nextZ / c.zoom) };
			cameraRef.current = { x: nextPan.x, y: nextPan.y, zoom: nextZ };
			schedulePaint();
		},
		[schedulePaint],
	);

	const zoomToCenter = useCallback(
		(nextZoom: number) => {
			const el = canvasRef.current;
			const c = cameraRef.current;
			const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
			if (!el) return setCamera(clamped, { x: c.x, y: c.y });
			zoomByFactor(clamped / c.zoom, { x: el.clientWidth / 2, y: el.clientHeight / 2, space: "viewport" });
		},
		[setCamera, zoomByFactor],
	);

	const applyWheel = useCallback(
		(w: { deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean; metaKey: boolean; shiftKey?: boolean; x: number; y: number; space: "viewport" | "artboard" }) => {
			const dx = normalizeWheel(w.deltaX, w.deltaMode);
			const dy = normalizeWheel(w.deltaY, w.deltaMode);
			if (w.ctrlKey || w.metaKey) {
				const clamped = Math.max(-35, Math.min(35, dy));
				zoomByFactor(Math.exp(-clamped * 0.01), { x: w.x, y: w.y, space: w.space });
			} else if (w.shiftKey && dx === 0 && dy !== 0) {
				panBy(-dy, 0);
			} else {
				panBy(-dx, -dy);
			}
		},
		[panBy, zoomByFactor],
	);

	// Listen for validated messages from our sandboxed artboard iframe (`e.source === frameRef.current.contentWindow`).
	useEffect(() => {
		const onMessage = (e: MessageEvent) => {
			if (!frameRef.current || e.source !== frameRef.current.contentWindow) return;
			const m = e.data;
			if (!m || typeof m !== "object") return;
			if (m.type === "booted") {
				setFrameBootSeq((n) => n + 1);
				return;
			}
			if (m.type === "rendered") {
				if (typeof m.scrollHeight === "number" && m.scrollHeight > 100) {
					setContentHeight(Math.min(4000, Math.max(400, Math.round(m.scrollHeight))));
				}
				if (m.selected && typeof m.selected === "object") {
					selectOverlayRef.current = m.selected as OverlayBox;
				} else if (!selectionRef.current) {
					selectOverlayRef.current = null;
				}
				if (m.pinRects && typeof m.pinRects === "object") {
					pinRectsRef.current = m.pinRects as Record<string, BoxRect>;
				}
				schedulePaint();
				return;
			}
			if (m.type === "rects") {
				if (m.selected && typeof m.selected === "object") {
					selectOverlayRef.current = m.selected as OverlayBox;
				} else if (m.selected === null) {
					selectOverlayRef.current = null;
				}
				if (m.pinRects && typeof m.pinRects === "object") {
					pinRectsRef.current = m.pinRects as Record<string, BoxRect>;
				}
				schedulePaint();
				return;
			}
			if (m.type === "hovered") {
				hoverOverlayRef.current = m.target && typeof m.target === "object" ? (m.target as OverlayBox) : null;
				schedulePaint();
				return;
			}
			if (m.type === "selected-rect" && m.rect && typeof m.nodeId === "string") {
				selectOverlayRef.current = {
					nodeId: m.nodeId,
					rect: m.rect as BoxRect,
					label: typeof m.label === "string" ? m.label : selectOverlayRef.current?.label ?? "",
				};
				schedulePaint();
				return;
			}
			if (m.type === "editing") {
				setInlineEditing(Boolean(m.active));
				if (m.active) hoverOverlayRef.current = null;
				schedulePaint();
				return;
			}
			if (m.type === "wheel") {
				applyWheel({
					deltaX: Number(m.deltaX ?? 0),
					deltaY: Number(m.deltaY ?? 0),
					deltaMode: Number(m.deltaMode ?? 0),
					ctrlKey: Boolean(m.ctrlKey),
					metaKey: Boolean(m.metaKey),
					shiftKey: Boolean(m.shiftKey),
					x: Number(m.clientX ?? 0),
					y: Number(m.clientY ?? 0),
					space: "artboard",
				});
				return;
			}
			if (m.type === "pinch" && typeof m.factor === "number") {
				zoomByFactor(m.factor, { x: Number(m.clientX ?? 0), y: Number(m.clientY ?? 0), space: "artboard" });
				return;
			}
			if (m.type === "pan-delta") {
				panBy(Number(m.dx ?? 0), Number(m.dy ?? 0));
				return;
			}
			if (m.type === "space") {
				setSpaceHeld(Boolean(m.held));
				return;
			}
			if (m.type === "selected") {
				const file = activeFileRef.current;
				if (!m.selection || !file) {
					selectOverlayRef.current = null;
					schedulePaint();
					void store.updateDesign(tab, { selection: null });
					return;
				}
				const raw = m.selection as Record<string, unknown>;
				const nodeId = typeof raw.nodeId === "string" ? raw.nodeId : undefined;
				const parsedNode = nodeId ? parsed?.byId.get(nodeId) : undefined;
				const rect = typeof raw.rect === "object" && raw.rect ? (raw.rect as BoxRect) : undefined;
				if (nodeId && rect) {
					selectOverlayRef.current = {
						nodeId,
						rect,
						label: typeof raw.label === "string" ? raw.label : `${String(raw.tag ?? "div")} · ${Math.round(rect.width)}×${Math.round(rect.height)}`,
					};
					schedulePaint();
				}
				const nextSel: DesignSelection = {
					file,
					nodeId,
					tag: String(raw.tag ?? parsedNode?.tag ?? "div"),
					id: typeof raw.id === "string" ? raw.id : undefined,
					classes: Array.isArray(raw.classes) ? raw.classes.map(String) : [],
					selector: String(raw.selector ?? (parsedNode && parsed ? selectorOf(parsedNode, parsed.byId) : "element")),
					lines: parsedNode ? { start: parsedNode.lineStart, end: parsedNode.lineEnd } : undefined,
					text: typeof raw.text === "string" ? raw.text : undefined,
					html: typeof raw.html === "string" ? raw.html : undefined,
					attrs: typeof raw.attrs === "object" && raw.attrs ? (raw.attrs as Record<string, string>) : undefined,
					styles: typeof raw.styles === "object" && raw.styles ? (raw.styles as Record<string, string>) : undefined,
					rect,
					source: "canvas",
				};
				void store.updateDesign(tab, { open: true, selection: nextSel });
				if (!m.silent) {
					setInspectorOpen(true);
					setInspectorTab("style");
				}
				return;
			}
			if (m.type === "text-edit" && typeof m.nodeId === "string" && typeof m.text === "string") {
				applyPatch({ op: "setText", nodeId: m.nodeId, text: m.text });
				return;
			}
			if (m.type === "resize" && typeof m.nodeId === "string") {
				const styles: Record<string, string | null> = {};
				if (typeof m.width === "string") styles.width = m.width;
				if (typeof m.height === "string") styles.height = m.height;
				if (Object.keys(styles).length) applyPatch({ op: "setStyle", nodeId: m.nodeId, styles });
				return;
			}
			if (m.type === "pin-at" && m.selection && activeFileRef.current) {
				const file = activeFileRef.current;
				const raw = m.selection as Record<string, unknown>;
				const nodeId = typeof raw.nodeId === "string" ? raw.nodeId : undefined;
				const parsedNode = nodeId ? parsed?.byId.get(nodeId) : undefined;
				const rect = typeof raw.rect === "object" && raw.rect ? (raw.rect as BoxRect) : undefined;
				if (nodeId && rect) {
					selectOverlayRef.current = {
						nodeId,
						rect,
						label: typeof raw.label === "string" ? raw.label : `${String(raw.tag ?? "div")}`,
					};
					schedulePaint();
				}
				const sel: DesignSelection = {
					file,
					nodeId,
					tag: String(raw.tag ?? "div"),
					id: typeof raw.id === "string" ? raw.id : undefined,
					classes: Array.isArray(raw.classes) ? raw.classes.map(String) : [],
					selector: String(raw.selector ?? "element"),
					lines: parsedNode ? { start: parsedNode.lineStart, end: parsedNode.lineEnd } : undefined,
					text: typeof raw.text === "string" ? raw.text : undefined,
					html: typeof raw.html === "string" ? raw.html : undefined,
					styles: typeof raw.styles === "object" && raw.styles ? (raw.styles as Record<string, string>) : undefined,
					rect,
					source: "canvas",
				};
				void store.updateDesign(tab, { open: true, selection: sel });
				setPendingPin({ x: Number(m.x ?? 0), y: Number(m.y ?? 0), selection: sel });
				setPinDraft("");
				return;
			}
			if (m.type === "pin-click" && typeof m.pinId === "string") {
				setInspectorOpen(true);
				setInspectorTab("notes");
				return;
			}
			if (m.type === "context-action" && typeof m.nodeId === "string") {
				if (m.action === "delete") applyPatch({ op: "delete", nodeId: m.nodeId });
				else if (m.action === "duplicate") applyPatch({ op: "duplicate", nodeId: m.nodeId });
			}
		};
		window.addEventListener("message", onMessage);
		return () => window.removeEventListener("message", onMessage);
	}, [applyPatch, applyWheel, panBy, parsed, schedulePaint, tab, zoomByFactor]);

	// Attach non-passive trackpad wheel & WebKit gesture pinch listeners directly to the canvas.
	useEffect(() => {
		if (!canvasEl) return;
		const onWheel = (e: WheelEvent) => {
			e.preventDefault();
			const rect = canvasEl.getBoundingClientRect();
			applyWheel({
				deltaX: e.deltaX,
				deltaY: e.deltaY,
				deltaMode: e.deltaMode,
				ctrlKey: e.ctrlKey,
				metaKey: e.metaKey,
				shiftKey: e.shiftKey,
				x: e.clientX - rect.left,
				y: e.clientY - rect.top,
				space: "viewport",
			});
		};
		let lastGestureScale = 1;
		const onGestureStart = (e: Event) => {
			e.preventDefault();
			const ge = e as Event & { scale?: number };
			lastGestureScale = typeof ge.scale === "number" && ge.scale > 0 ? ge.scale : 1;
		};
		const onGestureChange = (e: Event) => {
			e.preventDefault();
			const ge = e as Event & { scale?: number; clientX?: number; clientY?: number };
			const scale = typeof ge.scale === "number" && ge.scale > 0 ? ge.scale : 1;
			const factor = scale / (lastGestureScale || 1);
			lastGestureScale = scale;
			if (!Number.isFinite(factor) || factor <= 0 || Math.abs(factor - 1) <= 1e-4) return;
			const rect = canvasEl.getBoundingClientRect();
			const x = typeof ge.clientX === "number" ? ge.clientX - rect.left : rect.width / 2;
			const y = typeof ge.clientY === "number" ? ge.clientY - rect.top : rect.height / 2;
			zoomByFactor(factor, { x, y, space: "viewport" });
		};
		const onGestureEnd = (e: Event) => {
			e.preventDefault();
			lastGestureScale = 1;
		};
		canvasEl.addEventListener("wheel", onWheel, { passive: false });
		canvasEl.addEventListener("gesturestart", onGestureStart, { passive: false } as AddEventListenerOptions);
		canvasEl.addEventListener("gesturechange", onGestureChange, { passive: false } as AddEventListenerOptions);
		canvasEl.addEventListener("gestureend", onGestureEnd, { passive: false } as AddEventListenerOptions);
		return () => {
			canvasEl.removeEventListener("wheel", onWheel);
			canvasEl.removeEventListener("gesturestart", onGestureStart);
			canvasEl.removeEventListener("gesturechange", onGestureChange);
			canvasEl.removeEventListener("gestureend", onGestureEnd);
		};
	}, [canvasEl, applyWheel, zoomByFactor]);

	// Hold Space (when not typing) to drag-pan with left button; Delete/Duplicate/Escape on selected canvas node.
	useEffect(() => {
		const isEditable = (t: EventTarget | null) => {
			if (!(t instanceof HTMLElement)) return false;
			const tag = t.tagName.toLowerCase();
			return tag === "input" || tag === "textarea" || tag === "select" || t.isContentEditable;
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (inlineEditing || isEditable(e.target)) return;
			if (e.code === "Space" && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
				setSpaceHeld(true);
				return;
			}
			const insideDesign = canvasRef.current && (e.target === canvasRef.current || canvasRef.current.contains(e.target as Node));
			if (!insideDesign) return;
			const selId = selectionRef.current?.nodeId;
			if (e.key === "Escape" && selId) {
				selectOverlayRef.current = null;
				schedulePaint();
				void store.updateDesign(tab, { selection: null });
			} else if ((e.key === "Backspace" || e.key === "Delete") && selId) {
				e.preventDefault();
				applyPatch({ op: "delete", nodeId: selId });
			} else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d" && selId) {
				e.preventDefault();
				applyPatch({ op: "duplicate", nodeId: selId });
			}
		};
		const onKeyUp = (e: KeyboardEvent) => {
			if (e.code === "Space") setSpaceHeld(false);
		};
		const onBlur = () => setSpaceHeld(false);
		window.addEventListener("keydown", onKeyDown);
		window.addEventListener("keyup", onKeyUp);
		window.addEventListener("blur", onBlur);
		return () => {
			window.removeEventListener("keydown", onKeyDown);
			window.removeEventListener("keyup", onKeyUp);
			window.removeEventListener("blur", onBlur);
		};
	}, [applyPatch, inlineEditing, schedulePaint, tab]);

	// Fit & center artboard inside the available canvas viewport.
	const fitZoom = useCallback(() => {
		const el = canvasRef.current;
		if (!el || el.clientWidth < 40 || el.clientHeight < 40) return;
		const padX = 48;
		const padTop = 44;
		const padBottom = 32;
		const availW = Math.max(160, el.clientWidth - padX);
		const availH = Math.max(160, el.clientHeight - padTop - padBottom);
		const size = artboardSizeRef.current;
		const scaleW = availW / size.width;
		const scaleH = availH / size.height;
		const raw = size.fixed ? Math.min(scaleW, scaleH, 1) : Math.min(scaleW, 1);
		const z = Math.max(MIN_ZOOM, Math.min(1, Math.round(raw * 100) / 100));
		const x = Math.round((el.clientWidth - size.width * z) / 2);
		const y = size.fixed ? Math.round(padTop + Math.max(0, (availH - size.height * z) / 2)) : padTop;
		setCamera(z, { x, y });
	}, [setCamera]);

	// Auto-fit when opening a file or switching presets, without resetting user pan/zoom during edits.
	const fitKey = bundle ? `${bundle.file}|${preset}|${artboardSize.fixed ? `${artboardSize.width}x${artboardSize.height}` : "flow"}` : undefined;
	const lastFitKeyRef = useRef<string | undefined>(undefined);

	useEffect(() => {
		if (!canvasEl || !fitKey || lastFitKeyRef.current === fitKey) return;
		if (canvasEl.clientWidth >= 40 && canvasEl.clientHeight >= 40) {
			lastFitKeyRef.current = fitKey;
			fitZoom();
			return;
		}
		const ro = new ResizeObserver(() => {
			if (canvasEl.clientWidth >= 40 && canvasEl.clientHeight >= 40 && lastFitKeyRef.current !== fitKey) {
				lastFitKeyRef.current = fitKey;
				fitZoom();
				ro.disconnect();
			}
		});
		ro.observe(canvasEl);
		return () => ro.disconnect();
	}, [canvasEl, fitKey, fitZoom]);

	// Convert screen pointer coords to artboard CSS coords.
	const toArtboard = useCallback((clientX: number, clientY: number) => {
		const el = canvasRef.current;
		if (!el) return null;
		const rect = el.getBoundingClientRect();
		const c = cameraRef.current;
		const ax = (clientX - rect.left - c.x) / c.zoom;
		const ay = (clientY - rect.top - c.y) / c.zoom;
		const size = artboardSizeRef.current;
		const inside = ax >= 0 && ay >= 0 && ax <= size.width && ay <= size.height;
		return { ax, ay, inside };
	}, []);

	// Unified canvas interaction shield handlers: drag-to-pan, rAF-throttled hover, click-to-select/pin, dblclick-to-edit.
	const pointerSessionRef = useRef<
		| {
				pointerId: number;
				kind: "pan" | "pick";
				startX: number;
				startY: number;
				lastX: number;
				lastY: number;
				moved: boolean;
		  }
		| undefined
	>(undefined);

	const onShieldPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		canvasRef.current?.focus({ preventScroll: true });
		const isMiddle = e.button === 1;
		const isSpaceDrag = e.button === 0 && spaceHeld;
		if (isMiddle || isSpaceDrag) {
			e.preventDefault();
			pointerSessionRef.current = { pointerId: e.pointerId, kind: "pan", startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: true };
			setDraggingPan(true);
			try {
				e.currentTarget.setPointerCapture(e.pointerId);
			} catch {}
			return;
		}
		if (e.button !== 0) return;
		const pt = toArtboard(e.clientX, e.clientY);
		pointerSessionRef.current = {
			pointerId: e.pointerId,
			kind: pt?.inside ? "pick" : "pan",
			startX: e.clientX,
			startY: e.clientY,
			lastX: e.clientX,
			lastY: e.clientY,
			moved: false,
		};
		try {
			e.currentTarget.setPointerCapture(e.pointerId);
		} catch {}
	};

	const onShieldPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
		const sess = pointerSessionRef.current;
		if (sess && sess.pointerId === e.pointerId) {
			const dx = e.clientX - sess.lastX;
			const dy = e.clientY - sess.lastY;
			sess.lastX = e.clientX;
			sess.lastY = e.clientY;
			if (!sess.moved && Math.hypot(e.clientX - sess.startX, e.clientY - sess.startY) >= 4) {
				sess.moved = true;
				if (sess.kind === "pan") setDraggingPan(true);
			}
			if (sess.kind === "pan" && sess.moved && (dx || dy)) panBy(dx, dy);
			return;
		}
		if (modeRef.current === "preview" || inlineEditing) return;
		const pt = toArtboard(e.clientX, e.clientY);
		if (!pt || !pt.inside) {
			if (hoverOverlayRef.current) {
				hoverOverlayRef.current = null;
				schedulePaint();
				frameRef.current?.contentWindow?.postMessage({ type: "hover-clear" }, "*");
			}
			pendingHoverPtRef.current = null;
			return;
		}
		pendingHoverPtRef.current = { x: pt.ax, y: pt.ay };
		if (hoverRafRef.current === undefined) {
			hoverRafRef.current = requestAnimationFrame(() => {
				hoverRafRef.current = undefined;
				const next = pendingHoverPtRef.current;
				if (next) frameRef.current?.contentWindow?.postMessage({ type: "hover", x: next.x, y: next.y }, "*");
			});
		}
	};

	const onShieldPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
		const sess = pointerSessionRef.current;
		if (!sess || sess.pointerId !== e.pointerId) return;
		pointerSessionRef.current = undefined;
		setDraggingPan(false);
		try {
			e.currentTarget.releasePointerCapture(e.pointerId);
		} catch {}
		if (sess.moved) return;
		const pt = toArtboard(e.clientX, e.clientY);
		if (pt?.inside) {
			frameRef.current?.contentWindow?.postMessage({ type: "pick", x: pt.ax, y: pt.ay, annotate: modeRef.current === "annotate" }, "*");
		} else if (selectionRef.current) {
			selectOverlayRef.current = null;
			schedulePaint();
			void store.updateDesign(tab, { selection: null });
		}
	};

	const onShieldPointerLeave = () => {
		pendingHoverPtRef.current = null;
		if (hoverOverlayRef.current) {
			hoverOverlayRef.current = null;
			schedulePaint();
			frameRef.current?.contentWindow?.postMessage({ type: "hover-clear" }, "*");
		}
	};

	const onShieldDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
		if (modeRef.current !== "select") return;
		const pt = toArtboard(e.clientX, e.clientY);
		if (!pt?.inside) return;
		frameRef.current?.contentWindow?.postMessage({ type: "dblclick", x: pt.ax, y: pt.ay }, "*");
	};

	// Crisp 1× screen-space resize handle drag (works identically at 15% or 400% zoom).
	const resizeDragRef = useRef<
		| { pointerId: number; dir: "e" | "s" | "se"; nodeId: string; startX: number; startY: number; startW: number; startH: number; lastW?: string; lastH?: string }
		| undefined
	>(undefined);

	const onHandlePointerDown = (dir: "e" | "s" | "se") => (e: React.PointerEvent<HTMLDivElement>) => {
		const sel = selectOverlayRef.current;
		if (!sel || modeRef.current !== "select") return;
		e.preventDefault();
		e.stopPropagation();
		resizeDragRef.current = {
			pointerId: e.pointerId,
			dir,
			nodeId: sel.nodeId,
			startX: e.clientX,
			startY: e.clientY,
			startW: sel.rect.width,
			startH: sel.rect.height,
		};
		try {
			e.currentTarget.setPointerCapture(e.pointerId);
		} catch {}
	};

	const onHandlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
		const r = resizeDragRef.current;
		if (!r || r.pointerId !== e.pointerId) return;
		e.stopPropagation();
		const z = cameraRef.current.zoom || 1;
		const dx = (e.clientX - r.startX) / z;
		const dy = (e.clientY - r.startY) / z;
		const width = r.dir === "e" || r.dir === "se" ? `${Math.max(16, Math.round(r.startW + dx))}px` : undefined;
		const height = r.dir === "s" || r.dir === "se" ? `${Math.max(16, Math.round(r.startH + dy))}px` : undefined;
		r.lastW = width;
		r.lastH = height;
		frameRef.current?.contentWindow?.postMessage({ type: "resize-preview", nodeId: r.nodeId, width, height }, "*");
	};

	const onHandlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
		const r = resizeDragRef.current;
		if (!r || r.pointerId !== e.pointerId) return;
		e.stopPropagation();
		resizeDragRef.current = undefined;
		try {
			e.currentTarget.releasePointerCapture(e.pointerId);
		} catch {}
		if (r.lastW !== undefined || r.lastH !== undefined) {
			frameRef.current?.contentWindow?.postMessage({ type: "resize-commit", nodeId: r.nodeId, width: r.lastW, height: r.lastH }, "*");
		}
	};

	// Helper: create a new HTML file in `designs/` (auto-incrementing if taken) and write its content.
	const writeNewDesignFile = async (preferredPath: string, html: string): Promise<string> => {
		const existing = new Set(allFiles);
		const dot = preferredPath.lastIndexOf(".");
		const stem = dot > 0 ? preferredPath.slice(0, dot) : preferredPath;
		const ext = dot > 0 ? preferredPath.slice(dot) : ".html";
		let name = preferredPath;
		let i = 2;
		while (existing.has(name)) name = `${stem}-${i++}${ext}`;
		for (let attempt = 0; attempt < 20; attempt++) {
			try {
				await api.changeFiles(tab.agent, tab.session, { op: "file", path: name });
				break;
			} catch (e) {
				if (attempt < 19 && errText(e).includes("already something named")) {
					name = `${stem}-${i++}${ext}`;
					continue;
				}
				throw e;
			}
		}
		await api.writeFile(tab.agent, tab.session, name, html);
		return name;
	};

	// Create a new blank HTML artboard in `designs/`.
	const createBlank = async (chosenPreset: DesignPreset = preset === "auto" ? "desktop" : preset) => {
		const base =
			chosenPreset === "flyer-a4" || chosenPreset === "flyer-letter"
				? "flyer"
				: chosenPreset === "slide"
					? "slide"
					: chosenPreset === "square" || chosenPreset === "story"
						? "post"
						: "design";
		const title =
			chosenPreset === "flyer-a4" || chosenPreset === "flyer-letter"
				? "Untitled Flyer"
				: chosenPreset === "slide"
					? "Untitled Slide"
					: chosenPreset === "square" || chosenPreset === "story"
						? "Untitled Post"
						: "Untitled Design";
		const html = blankDesignHtml(title, chosenPreset);
		try {
			const name = await writeNewDesignFile(`designs/${base}.html`, html);
			tab.codeTick++;
			await refreshList();
			await store.openDesign(tab, name);
			store.flash(`Created ${basenameOf(name)}`, "good", 2000);
		} catch (e) {
			store.flash(`Could not create design: ${errText(e)}`, "bad");
		}
	};

	// Import one or more local `.html` files into the conversation's `designs/` folder and open the first.
	const importHtmlFiles = async (files: FileList | File[]) => {
		const htmlFiles = [...files].filter((f) => /\.html?$/i.test(f.name) || f.type === "text/html");
		if (!htmlFiles.length) {
			store.flash("Pick an .html file to load into Design.", "warn", 3000);
			return;
		}
		try {
			let firstOpened: string | undefined;
			for (const file of htmlFiles) {
				const rawName = file.name.replace(/[/\\:\0]/g, "-").trim() || "imported.html";
				const safeName = /\.html?$/i.test(rawName) ? rawName : `${rawName}.html`;
				const html = await file.text();
				const saved = await writeNewDesignFile(`designs/${safeName}`, html);
				if (!firstOpened) firstOpened = saved;
			}
			tab.codeTick++;
			await refreshList();
			if (firstOpened) {
				await store.openDesign(tab, firstOpened);
				store.flash(`Loaded ${htmlFiles.length === 1 ? basenameOf(firstOpened) : `${htmlFiles.length} designs`}`, "good", 2200);
			}
		} catch (e) {
			store.flash(`Could not load HTML file: ${errText(e)}`, "bad");
		}
	};

	// Rename the currently active design file.
	const renameActive = async () => {
		if (!activeFile) return;
		const dir = dirnameOf(activeFile);
		const was = basenameOf(activeFile);
		const dot = was.lastIndexOf(".");
		const typed = await store.pick({
			title: `Rename ${was}`,
			items: [],
			free: true,
			placeholder: "New file name (e.g. launch-flyer.html)",
			initial: was,
			selected: dot > 0 ? dot : was.length,
		});
		if (!typed) return;
		const clean = typed.trim().replace(/^\/+|\/+$/g, "");
		if (!clean || clean.includes("/") || clean.includes("\0") || clean === "." || clean === "..") {
			store.flash("Enter a valid file name without “/”.", "bad");
			return;
		}
		const nextName = /\.html?$/i.test(clean) ? clean : `${clean}.html`;
		const nextPath = dir ? `${dir}/${nextName}` : nextName;
		if (nextPath === activeFile) return;
		try {
			await api.changeFiles(tab.agent, tab.session, { op: "rename", path: activeFile, to: nextPath });
			const nextFiles = allFiles.map((f) => (f === activeFile ? nextPath : f));
			const nextPins = tab.design.pins.map((p) => (p.file === activeFile ? { ...p, file: nextPath } : p));
			tab.codeTick++;
			await store.updateDesign(tab, { open: true, files: nextFiles, activeFile: nextPath, pins: nextPins, selection: null });
			await refreshList();
			store.flash(`Renamed to ${nextName}`, "good", 2000);
		} catch (e) {
			store.flash(`Could not rename: ${errText(e)}`, "bad");
		}
	};

	// Duplicate the currently active design file alongside itself.
	const duplicateActive = async () => {
		if (!activeFile) return;
		const dir = dirnameOf(activeFile);
		try {
			const res = await api.changeFiles(tab.agent, tab.session, { op: "copy", paths: [activeFile], into: dir });
			const copyPath = res.paths[0];
			tab.codeTick++;
			await refreshList();
			if (copyPath) {
				await store.openDesign(tab, copyPath);
				store.flash(`Duplicated as ${basenameOf(copyPath)}`, "good", 2000);
			}
		} catch (e) {
			store.flash(`Could not duplicate: ${errText(e)}`, "bad");
		}
	};

	// Delete a design file after confirmation.
	const confirmDeleteFile = async (filePath: string) => {
		try {
			await api.changeFiles(tab.agent, tab.session, { op: "delete", paths: [filePath] });
			const remaining = allFiles.filter((f) => f !== filePath);
			const nextPins = tab.design.pins.filter((p) => p.file !== filePath);
			const nextActive = activeFile === filePath ? (remaining[0] ?? null) : activeFile;
			if (activeFile === filePath) {
				selectOverlayRef.current = null;
				hoverOverlayRef.current = null;
			}
			tab.codeTick++;
			await store.updateDesign(tab, {
				open: true,
				files: remaining,
				activeFile: nextActive,
				pins: nextPins,
				selection: tab.design.selection?.file === filePath ? null : tab.design.selection,
			});
			await refreshList();
			store.flash(`Deleted ${basenameOf(filePath)}`, "good", 2000);
		} catch (e) {
			store.flash(`Could not delete: ${errText(e)}`, "bad");
		}
	};

	const exportHtml = async () => {
		if (!activeFile) return;
		try {
			const res = await api.designExport(tab.agent, tab.session, activeFile);
			const blob = new Blob([res.html], { type: "text/html; charset=utf-8" });
			const url = URL.createObjectURL(blob);
			const a = document.createElement("a");
			a.href = url;
			a.download = res.name;
			a.click();
			URL.revokeObjectURL(url);
			store.flash(`Exported ${res.name}`, "good", 2000);
		} catch (e) {
			store.flash(`Export failed: ${errText(e)}`, "bad");
		}
	};

	const savePendingPin = async (sendNow = false) => {
		if (!pendingPin || !pinDraft.trim()) return;
		const s = pendingPin.selection;
		const note = pinDraft.trim();
		setPendingPin(undefined);
		setPinDraft("");
		await store.addDesignPin(tab, {
			file: s.file,
			nodeId: s.nodeId,
			tag: s.tag,
			selector: s.selector,
			lines: s.lines,
			text: s.text,
			html: s.html,
			styles: s.styles,
			note,
			x: pendingPin.x,
			y: pendingPin.y,
			rect: s.rect,
			source: "canvas",
		});
		if (sendNow) {
			await store.submit(tab, "Apply the pinned design annotations.");
		}
	};

	const addQuickNoteForSelection = async (sendNow = false) => {
		if (!selection || !quickNote.trim()) return;
		const note = quickNote.trim();
		setQuickNote("");
		await store.addDesignPin(tab, {
			file: selection.file,
			nodeId: selection.nodeId,
			tag: selection.tag,
			selector: selection.selector,
			lines: selection.lines,
			text: selection.text,
			html: selection.html,
			styles: selection.styles,
			note,
			x: selection.rect ? selection.rect.x + selection.rect.width : 24,
			y: selection.rect ? selection.rect.y : 24,
			rect: selection.rect,
			source: "canvas",
		});
		if (sendNow) {
			await store.submit(tab, "Apply the design feedback on the pointed-out element.");
		}
	};

	const openInCode = (file: string) => {
		store.setCodeFile(tab.key, file);
		store.setCodeView("files");
		store.open("code");
	};

	const selectLayerNode = (node: HtmlNode) => {
		if (!bundle || !parsed) return;
		frameRef.current?.contentWindow?.postMessage({ type: "select", nodeId: node.nodeId, scroll: true }, "*");
		const sel: DesignSelection = {
			file: bundle.file,
			nodeId: node.nodeId,
			tag: node.tag,
			id: node.attrs.find((a) => a.name === "id")?.value,
			classes: (node.attrs.find((a) => a.name === "class")?.value ?? "").trim().split(/\s+/).filter(Boolean),
			selector: selectorOf(node, parsed.byId),
			lines: { start: node.lineStart, end: node.lineEnd },
			text: node.textPreview || undefined,
			html: bundle.html.slice(node.start, node.end).slice(0, 1400),
			source: "canvas",
		};
		void store.updateDesign(tab, { open: true, selection: sel });
	};

	const fileItems = useMemo(
		() =>
			allFiles.length
				? allFiles.map((f) => ({ label: basenameOf(f), folder: dirnameOf(f), value: f }))
				: [{ label: "No designs yet", folder: "", value: "" }],
		[allFiles],
	);
	const presetItems = useMemo(
		() => DESIGN_PRESETS.map((p) => ({ label: p.width && p.height ? `${p.label} (${p.width}×${p.height})` : p.label, value: p.id })),
		[],
	);

	const selectedNode = selection?.nodeId ? parsed?.byId.get(selection.nodeId) : undefined;
	const selectedClass = selectedNode?.attrs.find((a) => a.name === "class")?.value ?? selection?.attrs?.class ?? "";
	const selectedHref = selectedNode?.attrs.find((a) => a.name === "href")?.value ?? selection?.attrs?.href ?? "";
	const selectedSrc = selectedNode?.attrs.find((a) => a.name === "src")?.value ?? selection?.attrs?.src ?? "";
	const selectedAlt = selectedNode?.attrs.find((a) => a.name === "alt")?.value ?? selection?.attrs?.alt ?? "";

	return (
		<SideSheet
			slot="design-panel"
			title="Design"
			sheet={sheet}
			onClose={() => {
				store.close("design");
				void store.updateDesign(tab, { open: false });
			}}
			bar={
				<>
					{/* Active design selector */}
					<Select
						items={fileItems}
						value={activeFile ?? ""}
						onValueChange={(v) => v && void store.openDesign(tab, String(v))}
					>
						<SelectTrigger size="sm" className="h-7 max-w-40 min-w-24 font-mono text-xs" aria-label="Design file">
							<SelectValue />
						</SelectTrigger>
						<SelectContent alignItemWithTrigger={false}>
							<SelectGroup>
								{fileItems.map((it) => (
									<SelectItem key={it.value || "__none"} value={it.value} disabled={!it.value}>
										<span className="truncate">{it.label}</span>
										{it.folder ? <span className="ml-2 font-mono text-[10px] text-muted-foreground">{it.folder}/</span> : null}
									</SelectItem>
								))}
							</SelectGroup>
						</SelectContent>
					</Select>

					{/* New / Load menu */}
					<DropdownMenu>
						<HoverTooltip>
							<TooltipTrigger
								render={
									<DropdownMenuTrigger
										render={<Button variant="ghost" size="icon-xs" data-action="design-new" aria-label="New or load design" />}
									/>
								}
							>
								<PlusIcon />
							</TooltipTrigger>
							<TooltipContent>New or load design</TooltipContent>
						</HoverTooltip>
						<DropdownMenuContent align="start">
							<DropdownMenuItem onClick={() => void createBlank("flyer-a4")}>
								<FilePlus2Icon />
								New A4 Flyer
							</DropdownMenuItem>
							<DropdownMenuItem onClick={() => void createBlank("desktop")}>
								<FilePlus2Icon />
								New Webpage
							</DropdownMenuItem>
							<DropdownMenuItem onClick={() => void createBlank("slide")}>
								<FilePlus2Icon />
								New Slide (16:9)
							</DropdownMenuItem>
							<DropdownMenuItem onClick={() => void createBlank("square")}>
								<FilePlus2Icon />
								New Social Post
							</DropdownMenuItem>
							<DropdownMenuSeparator />
							<DropdownMenuItem onClick={() => fileInputRef.current?.click()}>
								<UploadIcon />
								Load HTML file…
							</DropdownMenuItem>
							<DropdownMenuItem onClick={() => void store.pickFolder(tab)}>
								<FolderOpenIcon />
								Open folder…
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>

					{/* File actions menu (Rename, Duplicate, Edit HTML, Export, Delete) */}
					{activeFile ? (
						<DropdownMenu>
							<HoverTooltip>
								<TooltipTrigger
									render={
										<DropdownMenuTrigger
											render={<Button variant="ghost" size="icon-xs" data-action="design-file-menu" aria-label="Design file actions" />}
										/>
									}
								>
									<EllipsisIcon />
								</TooltipTrigger>
								<TooltipContent>Rename, duplicate, or delete {basenameOf(activeFile)}</TooltipContent>
							</HoverTooltip>
							<DropdownMenuContent align="start">
								<DropdownMenuItem onClick={() => void renameActive()}>
									<PencilIcon />
									Rename…
								</DropdownMenuItem>
								<DropdownMenuItem onClick={() => void duplicateActive()}>
									<CopyIcon />
									Duplicate
								</DropdownMenuItem>
								<DropdownMenuItem onClick={() => openInCode(activeFile)}>
									<CodeXmlIcon />
									Edit HTML in Files
								</DropdownMenuItem>
								<DropdownMenuItem onClick={() => void exportHtml()}>
									<DownloadIcon />
									Export standalone HTML
								</DropdownMenuItem>
								<DropdownMenuSeparator />
								<DropdownMenuItem variant="destructive" onClick={() => setDeletingFile(activeFile)}>
									<Trash2Icon />
									Delete {basenameOf(activeFile)}…
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
					) : null}

					<ToggleGroup
						aria-label="Design tool"
						variant="outline"
						size="sm"
						value={[mode]}
						onValueChange={(v) => v[0] && setMode(v[0] as ToolMode)}
					>
						<HoverTooltip>
							<TooltipTrigger render={<ToggleGroupItem value="select" data-tool="select" aria-label="Select and edit elements" />}><MousePointer2Icon /></TooltipTrigger>
							<TooltipContent>Select & edit (double-click text)</TooltipContent>
						</HoverTooltip>
						<HoverTooltip>
							<TooltipTrigger render={<ToggleGroupItem value="annotate" data-tool="annotate" aria-label="Pin annotations for the agent" />}><MessageSquarePlusIcon /></TooltipTrigger>
							<TooltipContent>Annotate & pin notes for agent</TooltipContent>
						</HoverTooltip>
						<HoverTooltip>
							<TooltipTrigger render={<ToggleGroupItem value="preview" data-tool="preview" aria-label="Clean preview" />}><EyeIcon /></TooltipTrigger>
							<TooltipContent>Clean preview</TooltipContent>
						</HoverTooltip>
					</ToggleGroup>

					<ButtonGroup>
						<HoverTooltip>
							<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Zoom out" onClick={() => zoomToCenter(Math.round((cameraRef.current.zoom / 1.15) * 100) / 100)} />}><ZoomOutIcon /></TooltipTrigger>
							<TooltipContent>Zoom out</TooltipContent>
						</HoverTooltip>
						<HoverTooltip>
							<TooltipTrigger render={<Button ref={zoomReadoutRef} variant="ghost" size="xs" data-slot="design-zoom" className="px-1.5 font-mono text-xs" onClick={fitZoom} />}>
								{Math.round(cameraRef.current.zoom * 100)}%
							</TooltipTrigger>
							<TooltipContent>Fit to view (two-finger pan & pinch to zoom)</TooltipContent>
						</HoverTooltip>
						<HoverTooltip>
							<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Zoom in" onClick={() => zoomToCenter(Math.round(cameraRef.current.zoom * 1.15 * 100) / 100)} />}><ZoomInIcon /></TooltipTrigger>
							<TooltipContent>Zoom in</TooltipContent>
						</HoverTooltip>
					</ButtonGroup>

					<ButtonGroup>
						<HoverTooltip>
							<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Undo design edit" disabled={!history.past.length} onClick={undo} />}><Undo2Icon /></TooltipTrigger>
							<TooltipContent>Undo edit</TooltipContent>
						</HoverTooltip>
						<HoverTooltip>
							<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Redo design edit" disabled={!history.future.length} onClick={redo} />}><Redo2Icon /></TooltipTrigger>
							<TooltipContent>Redo edit</TooltipContent>
						</HoverTooltip>
					</ButtonGroup>

					<span className="min-w-0 flex-1" />

					{saving ? <Badge variant="secondary">Saving</Badge> : null}
					{tab.design.pins.length ? (
						<Badge variant="secondary" data-slot="design-pin-count">
							{tab.design.pins.length} {tab.design.pins.length === 1 ? "pin" : "pins"}
						</Badge>
					) : null}

					<HoverTooltip>
						<TooltipTrigger
							render={
								<Button
									variant={inspectorOpen ? "secondary" : "ghost"}
									size="icon-xs"
									aria-label="Toggle inspector"
									onClick={() => setInspectorOpen((v) => !v)}
								/>
							}
						>
							<PanelRightIcon />
						</TooltipTrigger>
						<TooltipContent>{inspectorOpen ? "Hide inspector" : "Show inspector"}</TooltipContent>
					</HoverTooltip>
					{sheet ? (
						<HoverTooltip>
							<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Close design pane" onClick={() => (store.close("design"), void store.updateDesign(tab, { open: false }))} />}><XIcon /></TooltipTrigger>
							<TooltipContent>Close</TooltipContent>
						</HoverTooltip>
					) : null}
				</>
			}
		>
			{/* Hidden file input for "Load HTML file…" */}
			<input
				ref={fileInputRef}
				type="file"
				accept=".html,.htm,text/html"
				multiple
				className="hidden"
				onChange={(e) => {
					if (e.target.files?.length) void importHtmlFiles(e.target.files);
					e.target.value = "";
				}}
			/>

			{/* Slim context sub-bar: folder switcher, artboard tabs, size preset & refresh */}
			<div className="flex flex-none items-center gap-1.5 border-b border-line-soft px-2.5 py-1">
				<HoverTooltip>
					<TooltipTrigger
						render={
							<Button
								variant="ghost"
								size="xs"
								data-action="design-folder"
								className="h-6 max-w-44 shrink-0 gap-1 px-1.5 text-xs text-muted-foreground"
								onClick={() => void store.pickFolder(tab)}
							/>
						}
					>
						<FolderOpenIcon className="size-3.5 shrink-0" />
						<span className="truncate">{folderLabel}</span>
					</TooltipTrigger>
					<TooltipContent>Designs live in {folderLabel}. Click to open or switch folders.</TooltipContent>
				</HoverTooltip>

				{allFiles.length > 1 ? (
					<>
						<Separator orientation="vertical" className="h-3.5" />
						<div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
							{allFiles.map((f) => {
								const count = tab.design.pins.filter((p) => p.file === f).length;
								const active = f === activeFile;
								return (
									<Button
										key={f}
										variant={active ? "secondary" : "ghost"}
										size="xs"
										title={f}
										className="h-6 shrink-0 font-mono text-xs"
										onClick={() => void store.openDesign(tab, f)}
									>
										{basenameOf(f)}
										{count ? <Badge variant="outline" className="ml-1 px-1 py-0 text-[10px]">{count}</Badge> : null}
									</Button>
								);
							})}
						</div>
					</>
				) : (
					<span className="min-w-0 flex-1" />
				)}

				<Select
					items={presetItems}
					value={preset}
					onValueChange={(v) => v && void store.updateDesign(tab, { preset: v as DesignPreset })}
				>
					<SelectTrigger size="sm" className="h-6 w-32 shrink-0 text-xs" aria-label="Artboard size preset">
						<SelectValue />
					</SelectTrigger>
					<SelectContent alignItemWithTrigger={false}>
						<SelectGroup>
							{presetItems.map((p) => (
								<SelectItem key={p.value} value={p.value}>
									{p.label}
								</SelectItem>
							))}
						</SelectGroup>
					</SelectContent>
				</Select>

				<HoverTooltip>
					<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Refresh design" onClick={() => (void refreshList(), activeFile && void loadBundle(activeFile, false))} />}><RotateCwIcon /></TooltipTrigger>
					<TooltipContent>Refresh</TooltipContent>
				</HoverTooltip>
			</div>

			{/* Main split: Canvas + Inspector */}
			<div
				className="relative flex min-h-0 min-w-0 flex-1 overflow-hidden"
				onDragOver={(e) => {
					if ([...e.dataTransfer.types].includes("Files")) {
						e.preventDefault();
						if (!droppingFile) setDroppingFile(true);
					}
				}}
				onDragLeave={(e) => {
					if (e.currentTarget === e.target) setDroppingFile(false);
				}}
				onDrop={(e) => {
					e.preventDefault();
					setDroppingFile(false);
					if (e.dataTransfer.files?.length) void importHtmlFiles(e.dataTransfer.files);
				}}
			>
				{droppingFile ? (
					<div className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center bg-background/80 backdrop-blur-xs">
						<div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-primary px-8 py-6 text-center">
							<UploadIcon className="size-6 text-primary" />
							<span className="text-sm font-medium">Drop HTML file to load into Design</span>
							<span className="text-xs text-muted-foreground">Saves into {folderLabel}</span>
						</div>
					</div>
				) : null}

				{/* Canvas Area */}
				<div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-muted/40">
					{/* Inline annotation note bar when dropping a pin */}
					{pendingPin ? (
						<div className="flex flex-none items-center gap-2 border-b border-line-soft bg-background px-3 py-2">
							<Badge variant="secondary" className="shrink-0 font-mono text-xs">
								&lt;{pendingPin.selection.tag}&gt; {pendingPin.selection.lines ? `L${pendingPin.selection.lines.start}` : ""}
							</Badge>
							<Input
								autoFocus
								value={pinDraft}
								onChange={(e) => setPinDraft(e.target.value)}
								placeholder="What should the agent change on this element?"
								className="h-7 min-w-0 flex-1 text-xs"
								onKeyDown={(e) => {
									if (e.key === "Enter" && !e.shiftKey) {
										e.preventDefault();
										void savePendingPin(false);
									} else if (e.key === "Escape") {
										setPendingPin(undefined);
									}
								}}
							/>
							<Button size="xs" variant="secondary" disabled={!pinDraft.trim()} onClick={() => void savePendingPin(false)}>
								Pin note
							</Button>
							<Button size="xs" disabled={!pinDraft.trim()} onClick={() => void savePendingPin(true)}>
								<SendIcon data-icon="inline-start" />
								Send
							</Button>
							<Button size="icon-xs" variant="ghost" aria-label="Cancel pin" onClick={() => setPendingPin(undefined)}>
								<XIcon />
							</Button>
						</div>
					) : null}

					{!activeFile && !loadingList ? (
						<Empty className="m-auto max-w-lg px-6">
							<EmptyHeader>
								<EmptyMedia variant="icon"><PaletteIcon /></EmptyMedia>
								<EmptyTitle>Design with {tab.agent}</EmptyTitle>
								<EmptyDescription>
									A live canvas for HTML flyers, posters, slides, and webpages in{" "}
									<span className="font-mono text-foreground">{folderLabel}</span>. You and {tab.agent} edit the same file together.
								</EmptyDescription>
							</EmptyHeader>
							<div className="my-1 grid w-full gap-2 rounded-lg border border-line-soft bg-background/70 p-3 text-left text-xs text-muted-foreground">
								<div className="flex items-start gap-2">
									<MousePointer2Icon className="mt-0.5 size-3.5 shrink-0 text-primary" />
									<span>
										<strong className="font-medium text-foreground">Click to edit</strong> colors, fonts, and spacing — or double-click any text to rewrite it directly.
									</span>
								</div>
								<div className="flex items-start gap-2">
									<MessageSquarePlusIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
									<span>
										<strong className="font-medium text-foreground">Point & ask {tab.agent}</strong> by selecting an element or dropping pins, then typing in chat.
									</span>
								</div>
								<div className="flex items-start gap-2">
									<FolderOpenIcon className="mt-0.5 size-3.5 shrink-0 text-primary" />
									<span>
										<strong className="font-medium text-foreground">Files stay plain HTML</strong> — create a new one, drop an <span className="font-mono">.html</span> file here, or open any folder.
									</span>
								</div>
							</div>
							<EmptyContent className="flex flex-wrap justify-center gap-2">
								<Button size="sm" onClick={() => void createBlank("flyer-a4")}>
									<PlusIcon data-icon="inline-start" />
									New A4 Flyer
								</Button>
								<Button size="sm" variant="outline" onClick={() => void createBlank("desktop")}>
									New Webpage
								</Button>
								<Button size="sm" variant="outline" onClick={() => fileInputRef.current?.click()}>
									<UploadIcon data-icon="inline-start" />
									Load HTML file
								</Button>
								<Button size="sm" variant="outline" onClick={() => void store.pickFolder(tab)}>
									<FolderOpenIcon data-icon="inline-start" />
									Open folder
								</Button>
								<Button
									size="sm"
									variant="ghost"
									onClick={() => void store.submit(tab, "Design a clean modern launch flyer in designs/flyer.html (A4 format with :root CSS theme tokens) and open it in the design pane.")}
								>
									<SparklesIcon data-icon="inline-start" />
									Ask {tab.agent} for a flyer
								</Button>
							</EmptyContent>
						</Empty>
					) : loadingBundle && !bundle ? (
						<div className="flex flex-1 flex-col items-center justify-center gap-3 p-8">
							<Skeleton className="h-6 w-48" />
							<Skeleton className="h-96 w-full max-w-2xl rounded-xl" />
						</div>
					) : loadError ? (
						<Empty className="m-auto max-w-md">
							<EmptyHeader>
								<EmptyMedia variant="icon"><PaletteIcon /></EmptyMedia>
								<EmptyTitle>Could not load {activeFile ? basenameOf(activeFile) : "design"}</EmptyTitle>
								<EmptyDescription>{loadError}</EmptyDescription>
							</EmptyHeader>
							<EmptyContent className="flex flex-wrap justify-center gap-2">
								<Button size="sm" variant="outline" onClick={() => activeFile && void loadBundle(activeFile, true)}>
									Try again
								</Button>
								<Button size="sm" variant="outline" onClick={() => void store.pickFolder(tab)}>
									Open folder
								</Button>
							</EmptyContent>
						</Empty>
					) : (
						<div
							ref={setCanvasEl}
							tabIndex={-1}
							data-slot="design-canvas"
							className="relative min-h-0 min-w-0 flex-1 overflow-hidden select-none touch-none outline-none"
						>
							{/* Crisp 1× artboard header label (never scales with zoom) */}
							<div
								ref={labelRef}
								data-slot="design-label"
								className="pointer-events-none absolute top-0 left-0 z-10 -mt-6 flex items-center justify-between gap-2 px-0.5 text-xs text-muted-foreground"
							>
								<span className="truncate font-mono">
									{meta.label ? `${meta.label} · ${activeFile ? basenameOf(activeFile) : ""}` : activeFile ? basenameOf(activeFile) : ""}
								</span>
								<span className="shrink-0 font-mono">
									{artboardSize.width}×{artboardSize.height}
								</span>
							</div>

							{/* GPU-composited artboard stage: fixed-size iframe, transformed imperatively via stageRef */}
							<div
								ref={stageRef}
								data-slot="design-stage"
								style={{
									width: `${artboardSize.width}px`,
									height: `${artboardSize.height}px`,
									transformOrigin: "0 0",
								}}
								className="absolute top-0 left-0 bg-white shadow-md ring-1 ring-black/10 dark:ring-white/15"
							>
								<iframe
									ref={frameRef}
									src="design.html"
									title={activeFile ?? "Design artboard"}
									sandbox="allow-scripts"
									style={{
										width: `${artboardSize.width}px`,
										height: `${artboardSize.height}px`,
									}}
									className="block border-0 bg-white"
								/>
							</div>

							{/* Transparent canvas interaction shield: keeps ALL wheel/pinch/pan gestures on the parent
							    so panning across the artboard edge never breaks trackpad latching. Steps aside only
							    during Preview mode or active inline text editing. */}
							<div
								data-slot="design-shield"
								onPointerDown={onShieldPointerDown}
								onPointerMove={onShieldPointerMove}
								onPointerUp={onShieldPointerUp}
								onPointerCancel={onShieldPointerUp}
								onPointerLeave={onShieldPointerLeave}
								onDoubleClick={onShieldDoubleClick}
								className={cn(
									"absolute inset-0 z-10",
									(mode === "preview" && !spaceHeld && !draggingPan) || inlineEditing ? "pointer-events-none" : "pointer-events-auto",
									draggingPan ? "cursor-grabbing" : spaceHeld ? "cursor-grab" : mode === "annotate" ? "cursor-crosshair" : "",
								)}
							/>

							{/* Crisp 1× screen-space overlays: hover box, selection ring + handles, annotation pins.
							    Always stay exact screen pixel sizes regardless of zoom level. */}
							<div data-slot="design-overlays" className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
								{/* Hover outline */}
								<div
									ref={hoverBoxRef}
									data-slot="design-hover-box"
									style={{ display: "none" }}
									className="pointer-events-none absolute top-0 left-0 box-border border-[1.5px] border-dashed border-sky-500 bg-sky-500/5"
								>
									<div
										ref={hoverTagRef}
										className="pointer-events-none absolute -top-5 left-0 rounded bg-sky-600 px-1.5 py-0.5 font-mono text-[11px] leading-tight font-semibold whitespace-nowrap text-white shadow-xs"
									/>
								</div>

								{/* Selection ring + 1× tag pill + 1× resize handles */}
								<div
									ref={selectBoxRef}
									data-slot="design-select-box"
									style={{ display: "none" }}
									className="pointer-events-none absolute top-0 left-0 box-border border-2 border-blue-600 bg-blue-600/5"
								>
									<div
										ref={selectTagRef}
										className="pointer-events-none absolute -top-6 -left-0.5 rounded bg-blue-600 px-1.5 py-0.5 font-mono text-[11px] leading-tight font-semibold whitespace-nowrap text-white shadow-xs"
									/>
									{mode === "select" && !inlineEditing ? (
										<>
											<div
												data-handle="e"
												onPointerDown={onHandlePointerDown("e")}
												onPointerMove={onHandlePointerMove}
												onPointerUp={onHandlePointerUp}
												onPointerCancel={onHandlePointerUp}
												className="pointer-events-auto absolute top-1/2 -right-1.5 size-2.5 -translate-y-1/2 cursor-ew-resize rounded-[2px] border-[1.5px] border-blue-600 bg-white shadow-xs"
											/>
											<div
												data-handle="s"
												onPointerDown={onHandlePointerDown("s")}
												onPointerMove={onHandlePointerMove}
												onPointerUp={onHandlePointerUp}
												onPointerCancel={onHandlePointerUp}
												className="pointer-events-auto absolute -bottom-1.5 left-1/2 size-2.5 -translate-x-1/2 cursor-ns-resize rounded-[2px] border-[1.5px] border-blue-600 bg-white shadow-xs"
											/>
											<div
												data-handle="se"
												onPointerDown={onHandlePointerDown("se")}
												onPointerMove={onHandlePointerMove}
												onPointerUp={onHandlePointerUp}
												onPointerCancel={onHandlePointerUp}
												className="pointer-events-auto absolute -right-1.5 -bottom-1.5 size-2.5 cursor-nwse-resize rounded-[2px] border-[1.5px] border-blue-600 bg-white shadow-xs"
											/>
										</>
									) : null}
								</div>

								{/* 1× numbered annotation pins */}
								{filePins.map((pin, idx) => (
									<button
										key={pin.id}
										type="button"
										data-pin-id={pin.id}
										title={pin.note}
										ref={(el) => {
											if (el) pinElsRef.current.set(pin.id, el);
											else pinElsRef.current.delete(pin.id);
										}}
										style={{ display: "none" }}
										onClick={(e) => {
											e.stopPropagation();
											setInspectorOpen(true);
											setInspectorTab("notes");
										}}
										className="pointer-events-auto absolute top-0 left-0 flex h-[22px] min-w-[22px] cursor-pointer items-center justify-center rounded-full border-2 border-white bg-amber-500 px-1 text-[11px] font-bold text-zinc-950 shadow-md transition-colors hover:bg-blue-600 hover:text-white"
									>
										{idx + 1}
									</button>
								))}
							</div>
						</div>
					)}
				</div>

				{/* Right Inspector Panel */}
				{inspectorOpen ? (
					<div data-slot="design-inspector" className="flex w-72 shrink-0 flex-col border-l border-line-soft bg-background text-sm">
						<div className="flex flex-none items-center border-b border-line-soft px-2 pt-1.5 pb-1">
							<Tabs value={inspectorTab} onValueChange={(v) => setInspectorTab(v as InspectorTab)} className="w-full">
								<TabsList variant="line" className="w-full">
									<TabsTrigger value="style" className="text-xs">
										<SlidersHorizontalIcon className="size-3.5" />
										Style
									</TabsTrigger>
									<TabsTrigger value="layers" className="text-xs">
										<LayersIcon className="size-3.5" />
										Layers
									</TabsTrigger>
									<TabsTrigger value="tokens" className="text-xs">
										<PaletteIcon className="size-3.5" />
										Tokens
									</TabsTrigger>
									<TabsTrigger value="notes" className="text-xs">
										Notes
										{tab.design.pins.length ? <Badge variant="secondary" className="ml-1 px-1 py-0 text-[10px]">{tab.design.pins.length}</Badge> : null}
									</TabsTrigger>
								</TabsList>
							</Tabs>
						</div>

						<ScrollArea className="flex min-h-0 flex-1 flex-col">
							<ScrollContent className="flex flex-col gap-3 p-3">
								{inspectorTab === "style" ? (
									selection && selection.nodeId ? (
										<>
											{/* Selected Element Header */}
											<div className="flex items-start justify-between gap-2">
												<div className="min-w-0 flex-1">
													<div className="flex items-center gap-1.5">
														<Badge variant="secondary" className="font-mono text-xs">&lt;{selection.tag}&gt;</Badge>
														{selection.lines ? <span className="font-mono text-xs text-muted-foreground">L{selection.lines.start}–{selection.lines.end}</span> : null}
													</div>
													<p className="mt-1 truncate font-mono text-[11px] text-muted-foreground" title={selection.selector}>
														{selection.selector}
													</p>
												</div>
												<Button
													variant="ghost"
													size="icon-xs"
													aria-label="Clear selection"
													onClick={() => {
														void store.updateDesign(tab, { selection: null });
														frameRef.current?.contentWindow?.postMessage({ type: "select", nodeId: undefined }, "*");
													}}
												>
													<XIcon />
												</Button>
											</div>

											{/* Point out to agent */}
											<div className="flex flex-col gap-1.5 rounded-lg border border-line-soft bg-muted/40 p-2.5">
												<Label className="text-xs font-medium">Point out to agent</Label>
												<Textarea
													value={quickNote}
													onChange={(e) => setQuickNote(e.target.value)}
													placeholder="Describe what to change on this element…"
													rows={2}
													className="min-h-14 resize-none text-xs"
													onKeyDown={(e) => {
														if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
															e.preventDefault();
															void addQuickNoteForSelection(true);
														}
													}}
												/>
												<div className="flex items-center gap-1.5">
													<Button size="xs" variant="outline" className="flex-1" disabled={!quickNote.trim()} onClick={() => void addQuickNoteForSelection(false)}>
														<MessageSquarePlusIcon data-icon="inline-start" />
														Pin note
													</Button>
													<Button size="xs" className="flex-1" disabled={!quickNote.trim()} onClick={() => void addQuickNoteForSelection(true)}>
														<SendIcon data-icon="inline-start" />
														Send
													</Button>
												</div>
											</div>

											<Separator />

											{/* Direct Content Editing */}
											{selectedNode && !selectedNode.void && !selectedNode.selfClosing && selectedNode.children.length === 0 ? (
												<div className="flex flex-col gap-1">
													<Label className="text-xs text-muted-foreground">Text</Label>
													<Textarea
														key={`${selection.nodeId}:text`}
														defaultValue={selection.text ?? ""}
														rows={2}
														className="min-h-12 resize-y text-xs"
														onBlur={(e) => applyPatch({ op: "setText", nodeId: selection.nodeId!, text: e.target.value })}
													/>
												</div>
											) : null}

											<PropInput
												label="Classes"
												value={selectedClass}
												placeholder="hero title"
												onCommit={(v) => applyPatch({ op: "setAttr", nodeId: selection.nodeId!, name: "class", value: v || null })}
											/>

											{selection.tag === "img" ? (
												<div className="grid grid-cols-1 gap-2">
													<PropInput
														label="Image src"
														value={selectedSrc}
														placeholder="./photo.png"
														onCommit={(v) => applyPatch({ op: "setAttr", nodeId: selection.nodeId!, name: "src", value: v || null })}
													/>
													<PropInput
														label="Alt text"
														value={selectedAlt}
														placeholder="Description"
														onCommit={(v) => applyPatch({ op: "setAttr", nodeId: selection.nodeId!, name: "alt", value: v || null })}
													/>
												</div>
											) : null}

											{selection.tag === "a" ? (
												<PropInput
													label="Link href"
													value={selectedHref}
													placeholder="https://..."
													onCommit={(v) => applyPatch({ op: "setAttr", nodeId: selection.nodeId!, name: "href", value: v || null })}
												/>
											) : null}

											<Separator />

											{/* Typography */}
											<div className="flex flex-col gap-2">
												<span className="text-xs font-medium text-foreground">Typography</span>
												<div className="grid grid-cols-2 gap-2">
													<PropInput
														label="Size"
														value={selection.styles?.fontSize ?? ""}
														placeholder="16px"
														onCommit={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { "font-size": v || null } })}
													/>
													<div className="flex flex-col gap-1">
														<Label className="text-xs text-muted-foreground">Weight</Label>
														<Select
															items={WEIGHT_ITEMS}
															value={WEIGHT_ITEMS.some((w) => w.value === selection.styles?.fontWeight) ? (selection.styles?.fontWeight ?? "") : ""}
															onValueChange={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { "font-weight": v ? String(v) : null } })}
														>
															<SelectTrigger size="sm" className="h-7 text-xs">
																<SelectValue />
															</SelectTrigger>
															<SelectContent alignItemWithTrigger={false}>
																<SelectGroup>
																	{WEIGHT_ITEMS.map((w) => (
																		<SelectItem key={w.value || "__def"} value={w.value}>{w.label}</SelectItem>
																	))}
																</SelectGroup>
															</SelectContent>
														</Select>
													</div>
												</div>
												<ColorInput
													label="Text color"
													value={selection.styles?.color ?? ""}
													onCommit={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { color: v || null } })}
												/>
												<div className="grid grid-cols-2 gap-2">
													<PropInput
														label="Line height"
														value={selection.styles?.lineHeight ?? ""}
														placeholder="1.4"
														onCommit={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { "line-height": v || null } })}
													/>
													<PropInput
														label="Letter spacing"
														value={selection.styles?.letterSpacing ?? ""}
														placeholder="0px"
														onCommit={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { "letter-spacing": v || null } })}
													/>
												</div>
												<div className="flex items-center justify-between">
													<Label className="text-xs text-muted-foreground">Align</Label>
													<ToggleGroup
														variant="outline"
														size="sm"
														value={selection.styles?.textAlign ? [selection.styles.textAlign] : []}
														onValueChange={(v) => v[0] && applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { "text-align": v[0] } })}
													>
														<ToggleGroupItem value="left" aria-label="Align left"><AlignLeftIcon /></ToggleGroupItem>
														<ToggleGroupItem value="center" aria-label="Align center"><AlignCenterIcon /></ToggleGroupItem>
														<ToggleGroupItem value="right" aria-label="Align right"><AlignRightIcon /></ToggleGroupItem>
													</ToggleGroup>
												</div>
											</div>

											<Separator />

											{/* Appearance */}
											<div className="flex flex-col gap-2">
												<span className="text-xs font-medium text-foreground">Appearance</span>
												<ColorInput
													label="Background"
													value={selection.styles?.backgroundColor ?? ""}
													onCommit={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { "background-color": v || null } })}
												/>
												<div className="grid grid-cols-2 gap-2">
													<PropInput
														label="Radius"
														value={selection.styles?.borderRadius ?? ""}
														placeholder="8px"
														onCommit={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { "border-radius": v || null } })}
													/>
													<PropInput
														label="Opacity"
														value={selection.styles?.opacity ?? ""}
														placeholder="1"
														onCommit={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { opacity: v || null } })}
													/>
												</div>
												<PropInput
													label="Border"
													value={selection.styles?.border ?? ""}
													placeholder="1px solid #e4e4e7"
													onCommit={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { border: v || null } })}
												/>
											</div>

											<Separator />

											{/* Layout & Spacing */}
											<div className="flex flex-col gap-2">
												<span className="text-xs font-medium text-foreground">Layout & Spacing</span>
												<div className="grid grid-cols-2 gap-2">
													<PropInput
														label="Width"
														value={selection.styles?.width ?? ""}
														placeholder="auto"
														onCommit={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { width: v || null } })}
													/>
													<PropInput
														label="Height"
														value={selection.styles?.height ?? ""}
														placeholder="auto"
														onCommit={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { height: v || null } })}
													/>
													<PropInput
														label="Padding"
														value={selection.styles?.padding ?? ""}
														placeholder="16px"
														onCommit={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { padding: v || null } })}
													/>
													<PropInput
														label="Margin"
														value={selection.styles?.margin ?? ""}
														placeholder="0px"
														onCommit={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { margin: v || null } })}
													/>
													<PropInput
														label="Gap"
														value={selection.styles?.gap ?? ""}
														placeholder="12px"
														onCommit={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { gap: v || null } })}
													/>
													<div className="flex flex-col gap-1">
														<Label className="text-xs text-muted-foreground">Display</Label>
														<Select
															items={DISPLAY_ITEMS}
															value={DISPLAY_ITEMS.some((d) => d.value === selection.styles?.display) ? (selection.styles?.display ?? "") : ""}
															onValueChange={(v) => applyPatch({ op: "setStyle", nodeId: selection.nodeId!, styles: { display: v ? String(v) : null } })}
														>
															<SelectTrigger size="sm" className="h-7 text-xs">
																<SelectValue />
															</SelectTrigger>
															<SelectContent alignItemWithTrigger={false}>
																<SelectGroup>
																	{DISPLAY_ITEMS.map((d) => (
																		<SelectItem key={d.value || "__def"} value={d.value}>{d.label}</SelectItem>
																	))}
																</SelectGroup>
															</SelectContent>
														</Select>
													</div>
												</div>
											</div>

											<Separator />

											{/* Structural Actions */}
											<div className="flex items-center gap-1">
												<HoverTooltip>
													<TooltipTrigger render={<Button variant="outline" size="icon-xs" aria-label="Move element up" onClick={() => applyPatch({ op: "move", nodeId: selection.nodeId!, direction: "up" })} />}><ArrowUpIcon /></TooltipTrigger>
													<TooltipContent>Move earlier</TooltipContent>
												</HoverTooltip>
												<HoverTooltip>
													<TooltipTrigger render={<Button variant="outline" size="icon-xs" aria-label="Move element down" onClick={() => applyPatch({ op: "move", nodeId: selection.nodeId!, direction: "down" })} />}><ArrowDownIcon /></TooltipTrigger>
													<TooltipContent>Move later</TooltipContent>
												</HoverTooltip>
												<HoverTooltip>
													<TooltipTrigger render={<Button variant="outline" size="icon-xs" aria-label="Duplicate element" onClick={() => applyPatch({ op: "duplicate", nodeId: selection.nodeId! })} />}><CopyIcon /></TooltipTrigger>
													<TooltipContent>Duplicate</TooltipContent>
												</HoverTooltip>
												<span className="flex-1" />
												<HoverTooltip>
													<TooltipTrigger render={<Button variant="outline" size="icon-xs" aria-label="Delete element" className="text-destructive" onClick={() => applyPatch({ op: "delete", nodeId: selection.nodeId! })} />}><Trash2Icon /></TooltipTrigger>
													<TooltipContent>Delete element</TooltipContent>
												</HoverTooltip>
											</div>
										</>
									) : (
										<Empty className="py-10">
											<EmptyHeader>
												<EmptyMedia variant="icon"><MousePointer2Icon /></EmptyMedia>
												<EmptyTitle>No element selected</EmptyTitle>
												<EmptyDescription>Click any element on the artboard to inspect, edit directly, or point it out to the agent.</EmptyDescription>
											</EmptyHeader>
										</Empty>
									)
								) : inspectorTab === "layers" ? (
									parsed?.roots.length ? (
										<div className="flex flex-col gap-0.5">
											<LayerRows nodes={parsed.roots} depth={0} selectedId={selection?.nodeId} onPick={selectLayerNode} />
										</div>
									) : (
										<Empty className="py-10">
											<EmptyHeader>
												<EmptyMedia variant="icon"><LayersIcon /></EmptyMedia>
												<EmptyTitle>No layers</EmptyTitle>
												<EmptyDescription>Open an HTML file to browse its element tree.</EmptyDescription>
											</EmptyHeader>
										</Empty>
									)
								) : inspectorTab === "tokens" ? (
									tokens.length ? (
										<div className="flex flex-col gap-2.5">
											<p className="text-xs text-muted-foreground">
												Theme variables in <code className="font-mono">:root</code>. Changes patch <code className="font-mono">&lt;style&gt;</code> directly.
											</p>
											{tokens.map((tok) =>
												isHexColor(tok.value) ? (
													<ColorInput
														key={tok.name}
														label={tok.name}
														value={tok.value}
														onCommit={(v) => v && applyPatch({ op: "setToken", name: tok.name, value: v })}
													/>
												) : (
													<PropInput
														key={tok.name}
														label={tok.name}
														value={tok.value}
														onCommit={(v) => v && applyPatch({ op: "setToken", name: tok.name, value: v })}
													/>
												),
											)}
										</div>
									) : (
										<Empty className="py-10">
											<EmptyHeader>
												<EmptyMedia variant="icon"><PaletteIcon /></EmptyMedia>
												<EmptyTitle>No CSS tokens</EmptyTitle>
												<EmptyDescription>Define custom properties inside <code className="font-mono">:root {"{ --accent: ... }"}</code> to edit colors and fonts globally here.</EmptyDescription>
											</EmptyHeader>
										</Empty>
									)
								) : (
									/* Notes / Pins Tab */
									tab.design.pins.length ? (
										<div className="flex flex-col gap-2.5">
											<div className="flex items-center gap-1.5">
												<Button
													size="xs"
													className="flex-1"
													onClick={() => void store.submit(tab, "Apply these design annotations.")}
												>
													<SendIcon data-icon="inline-start" />
													Send all ({tab.design.pins.length})
												</Button>
												<Button size="xs" variant="outline" onClick={() => void store.clearDesignPins(tab)}>
													Clear
												</Button>
											</div>
											{tab.design.pins.map((pin: DesignPin, idx: number) => (
												<div
													key={pin.id}
													className="flex flex-col gap-1 rounded-lg border border-line-soft bg-muted/30 p-2.5"
												>
													<div className="flex items-center justify-between gap-1.5">
														<button
															type="button"
															className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
															onClick={() => store.focusDesignElement(tab, pin.file, pin.nodeId)}
														>
															<Badge variant="secondary" className="shrink-0 px-1.5 py-0 text-[10px]">#{idx + 1}</Badge>
															<span className="truncate font-mono text-xs">&lt;{pin.tag}&gt; {pin.selector}</span>
														</button>
														<Button
															variant="ghost"
															size="icon-xs"
															aria-label="Remove pin"
															onClick={() => void store.removeDesignPin(tab, pin.id)}
														>
															<XIcon />
														</Button>
													</div>
													<p className="text-xs text-foreground">{pin.note}</p>
													<span className="font-mono text-[10px] text-muted-foreground">
														{pin.file}{pin.lines ? ` · L${pin.lines.start}–${pin.lines.end}` : ""}
													</span>
												</div>
											))}
										</div>
									) : (
										<Empty className="py-10">
											<EmptyHeader>
												<EmptyMedia variant="icon"><MessageSquarePlusIcon /></EmptyMedia>
												<EmptyTitle>No annotations yet</EmptyTitle>
												<EmptyDescription>Switch to Annotate mode and click anywhere on the design to pin notes for the agent.</EmptyDescription>
											</EmptyHeader>
										</Empty>
									)
								)}
							</ScrollContent>
						</ScrollArea>
					</div>
				) : null}
			</div>

			<ConfirmDialog
				open={Boolean(deletingFile)}
				onOpenChange={(open) => !open && setDeletingFile(undefined)}
				title={deletingFile ? `Delete ${basenameOf(deletingFile)}?` : "Delete design?"}
				description={deletingFile ? `This permanently removes ${deletingFile} from ${folderLabel}.` : undefined}
				confirmLabel="Delete"
				confirmAction="design-delete-confirm"
				onConfirm={() => {
					const target = deletingFile;
					setDeletingFile(undefined);
					if (target) void confirmDeleteFile(target);
				}}
			/>
		</SideSheet>
	);
}
