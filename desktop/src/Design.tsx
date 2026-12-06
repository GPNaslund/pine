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
	EyeIcon,
	LayersIcon,
	MessageSquarePlusIcon,
	MousePointer2Icon,
	PaletteIcon,
	PanelRightIcon,
	PlusIcon,
	Redo2Icon,
	RotateCwIcon,
	SendIcon,
	SlidersHorizontalIcon,
	SparklesIcon,
	Trash2Icon,
	Undo2Icon,
	XIcon,
	ZoomInIcon,
	ZoomOutIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMediaQuery } from "usehooks-ts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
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
import { errText } from "./text.ts";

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

/** Recursive DOM layer row for the Layers tab. */
function LayerRows({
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
}

const MIN_ZOOM = 0.15;
const MAX_ZOOM = 4;

const normalizeWheel = (delta: number, deltaMode: number): number => (deltaMode === 1 ? delta * 16 : deltaMode === 2 ? delta * 100 : delta);

export function DesignPanel({ tab }: { tab: Tab }) {
	useModel(tab);
	useModel(store);
	useModel(DISK);

	const sheet = !useMediaQuery(ROOM);
	const frameRef = useRef<HTMLIFrameElement>(null);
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

	// Tool, camera (pan + zoom), inspector, undo/redo, pin popover state.
	const [mode, setMode] = useState<ToolMode>("select");
	const [inspectorOpen, setInspectorOpen] = useState(true);
	const [inspectorTab, setInspectorTab] = useState<InspectorTab>("style");
	const [zoom, setZoom] = useState(1);
	const [pan, setPan] = useState({ x: 24, y: 44 });
	const zoomRef = useRef(zoom);
	const panRef = useRef(pan);
	zoomRef.current = zoom;
	panRef.current = pan;
	const [spaceHeld, setSpaceHeld] = useState(false);
	const [draggingPan, setDraggingPan] = useState(false);
	const [contentHeight, setContentHeight] = useState(900);
	const [history, setHistory] = useState<{ past: string[]; future: string[] }>({ past: [], future: [] });
	const [pendingPin, setPendingPin] = useState<PendingPin>();
	const [pinDraft, setPinDraft] = useState("");
	const [quickNote, setQuickNote] = useState("");
	const [saving, setSaving] = useState(false);

	// Ref tracking our latest saved HTML so our own writes don't trigger redundant reloads or wipe undo history.
	const lastWrittenRef = useRef<{ file: string; html: string } | undefined>(undefined);
	const activeFileRef = useRef<string | undefined>(undefined);

	const allFiles = useMemo(() => {
		const merged = [...tab.design.files, ...discovered];
		return [...new Set(merged)];
	}, [tab.design.files, discovered]);

	const activeFile = tab.design.activeFile && allFiles.includes(tab.design.activeFile) ? tab.design.activeFile : (tab.design.activeFile ?? allFiles[0]);
	activeFileRef.current = activeFile;

	const preset: DesignPreset = tab.design.preset ?? "auto";
	const selection = tab.design.selection?.file === activeFile ? tab.design.selection : undefined;
	const filePins = useMemo(() => tab.design.pins.filter((p) => p.file === activeFile), [tab.design.pins, activeFile]);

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

	// Discover HTML design files in the conversation's folder.
	const refreshList = useCallback(async () => {
		setLoadingList(true);
		try {
			const res = await api.designList(tab.agent, tab.session);
			setDiscovered(res.files);
			if (!tab.design.activeFile && res.files.length) {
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
	}, [refreshList, tab.codeTick, store.diskTick]);

	// Load active HTML file + local relative assets bundle.
	const loadBundle = useCallback(
		async (file: string, resetHistory = false) => {
			setLoadingBundle(true);
			setLoadError(undefined);
			try {
				const next = await api.designBundle(tab.agent, tab.session, file);
				// Skip wiping local undo history if this reload matches our own just-written content.
				const isOwnWrite = lastWrittenRef.current?.file === file && lastWrittenRef.current.html === next.html;
				setBundle(next);
				if (resetHistory && !isOwnWrite) setHistory({ past: [], future: [] });
			} catch (e) {
				setLoadError(errText(e));
				setBundle(undefined);
			} finally {
				setLoadingBundle(false);
			}
		},
		[tab.agent, tab.session],
	);

	useEffect(() => {
		if (!activeFile) {
			setBundle(undefined);
			return;
		}
		void loadBundle(activeFile, true);
	}, [activeFile, loadBundle]);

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
		const pinMarkers = filePins.map((p, i) => ({
			id: p.id,
			num: i + 1,
			nodeId: p.nodeId,
			x: p.x,
			y: p.y,
			note: p.note,
		}));
		win.postMessage(
			{
				type: "render",
				file: bundle.file,
				html: instrumented.html,
				assets: bundle.assets,
				selectedId: selection?.nodeId,
				mode,
				pins: pinMarkers,
			},
			"*",
		);
	}, [frameBootSeq, instrumented, bundle]);

	// Sync mode changes without re-rendering DOM.
	useEffect(() => {
		if (!frameReady) return;
		frameRef.current?.contentWindow?.postMessage({ type: "mode", mode }, "*");
	}, [frameReady, mode]);

	// Sync pins live without re-rendering DOM.
	useEffect(() => {
		if (!frameReady) return;
		const pinMarkers = filePins.map((p, i) => ({
			id: p.id,
			num: i + 1,
			nodeId: p.nodeId,
			x: p.x,
			y: p.y,
			note: p.note,
		}));
		frameRef.current?.contentWindow?.postMessage({ type: "pins", pins: pinMarkers }, "*");
	}, [frameReady, filePins]);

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

	// Camera helpers: synced refs + state so 120Hz trackpad gestures never drop deltas between renders.
	const setCamera = useCallback((nextZoom: number, nextPan: { x: number; y: number }) => {
		const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
		zoomRef.current = z;
		panRef.current = nextPan;
		setZoom(z);
		setPan(nextPan);
	}, []);

	const panBy = useCallback((dx: number, dy: number) => {
		const p = panRef.current;
		const next = { x: p.x + dx, y: p.y + dy };
		panRef.current = next;
		setPan(next);
	}, []);

	const zoomByFactor = useCallback(
		(factor: number, focal: { x: number; y: number; space: "viewport" | "artboard" }) => {
			const z = zoomRef.current;
			const p = panRef.current;
			const nextZ = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z * factor));
			if (Math.abs(nextZ - z) < 1e-5) return;
			const nextPan =
				focal.space === "artboard"
					? { x: p.x + focal.x * (z - nextZ), y: p.y + focal.y * (z - nextZ) }
					: { x: focal.x - (focal.x - p.x) * (nextZ / z), y: focal.y - (focal.y - p.y) * (nextZ / z) };
			setCamera(nextZ, nextPan);
		},
		[setCamera],
	);

	const zoomToCenter = useCallback(
		(nextZoom: number) => {
			const el = canvasRef.current;
			const z = zoomRef.current;
			const clamped = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, nextZoom));
			if (!el) return setCamera(clamped, panRef.current);
			zoomByFactor(clamped / z, { x: el.clientWidth / 2, y: el.clientHeight / 2, space: "viewport" });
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
					void store.updateDesign(tab, { selection: null });
					return;
				}
				const raw = m.selection as Record<string, unknown>;
				const nodeId = typeof raw.nodeId === "string" ? raw.nodeId : undefined;
				const parsedNode = nodeId ? parsed?.byId.get(nodeId) : undefined;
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
					rect: typeof raw.rect === "object" && raw.rect ? (raw.rect as DesignSelection["rect"]) : undefined,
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
					rect: typeof raw.rect === "object" && raw.rect ? (raw.rect as DesignSelection["rect"]) : undefined,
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
	}, [applyPatch, applyWheel, panBy, parsed, tab, zoomByFactor]);

	// Attach non-passive trackpad wheel, WebKit gesture pinch, and drag-to-pan listeners to the canvas.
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

	// Hold Space (when not typing in a text input) to drag-pan the canvas with the left button.
	useEffect(() => {
		const isEditable = (t: EventTarget | null) => {
			if (!(t instanceof HTMLElement)) return false;
			const tag = t.tagName.toLowerCase();
			return tag === "input" || tag === "textarea" || tag === "select" || t.isContentEditable;
		};
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.code === "Space" && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditable(e.target)) {
				setSpaceHeld(true);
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
	}, []);

	// Fit & center artboard inside the available canvas viewport.
	const fitZoom = useCallback(() => {
		const el = canvasRef.current;
		if (!el || el.clientWidth < 40 || el.clientHeight < 40) return;
		const padX = 48;
		const padTop = 44;
		const padBottom = 32;
		const availW = Math.max(160, el.clientWidth - padX);
		const availH = Math.max(160, el.clientHeight - padTop - padBottom);
		const scaleW = availW / artboardSize.width;
		const scaleH = availH / artboardSize.height;
		const raw = artboardSize.fixed ? Math.min(scaleW, scaleH, 1) : Math.min(scaleW, 1);
		const z = Math.max(MIN_ZOOM, Math.min(1, Math.round(raw * 100) / 100));
		const x = Math.round((el.clientWidth - artboardSize.width * z) / 2);
		const y = artboardSize.fixed ? Math.round(padTop + Math.max(0, (availH - artboardSize.height * z) / 2)) : padTop;
		setCamera(z, { x, y });
	}, [artboardSize.width, artboardSize.height, artboardSize.fixed, setCamera]);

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

	// Pointer drag-to-pan (Space + left-drag, middle-mouse drag, or dragging empty canvas background).
	const dragPanRef = useRef<{ pointerId: number; lastX: number; lastY: number } | undefined>(undefined);
	const onCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
		const isMiddle = e.button === 1;
		const isSpaceDrag = e.button === 0 && spaceHeld;
		const isBgDrag = e.button === 0 && e.target === e.currentTarget;
		if (!isMiddle && !isSpaceDrag && !isBgDrag) return;
		e.preventDefault();
		dragPanRef.current = { pointerId: e.pointerId, lastX: e.clientX, lastY: e.clientY };
		setDraggingPan(true);
		try {
			e.currentTarget.setPointerCapture(e.pointerId);
		} catch {}
	};
	const onCanvasPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
		const d = dragPanRef.current;
		if (!d || d.pointerId !== e.pointerId) return;
		const dx = e.clientX - d.lastX;
		const dy = e.clientY - d.lastY;
		d.lastX = e.clientX;
		d.lastY = e.clientY;
		if (dx || dy) panBy(dx, dy);
	};
	const endCanvasPan = (e: React.PointerEvent<HTMLDivElement>) => {
		const d = dragPanRef.current;
		if (!d || d.pointerId !== e.pointerId) return;
		dragPanRef.current = undefined;
		setDraggingPan(false);
		try {
			e.currentTarget.releasePointerCapture(e.pointerId);
		} catch {}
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
					: "Untitled Design";
		const existing = new Set(allFiles);
		let name = `designs/${base}.html`;
		let i = 2;
		while (existing.has(name)) name = `designs/${base}-${i++}.html`;
		const html = blankDesignHtml(title, chosenPreset);
		try {
			// `writeFile` only writes into folders that already exist, so create the file (and `designs/`)
			// via `changeFiles` first; if an unlisted file already took that name, bump the number.
			for (let attempt = 0; attempt < 20; attempt++) {
				try {
					await api.changeFiles(tab.agent, tab.session, { op: "file", path: name });
					break;
				} catch (e) {
					if (attempt < 19 && errText(e).includes("already something named")) {
						name = `designs/${base}-${i++}.html`;
						continue;
					}
					throw e;
				}
			}
			await api.writeFile(tab.agent, tab.session, name, html);
			tab.codeTick++;
			await refreshList();
			await store.openDesign(tab, name);
			store.flash(`Created ${name}`, "good", 2000);
		} catch (e) {
			store.flash(`Could not create design: ${errText(e)}`, "bad");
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
		() => (allFiles.length ? allFiles.map((f) => ({ label: f, value: f })) : [{ label: "No HTML files", value: "" }]),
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
					<Select
						items={fileItems}
						value={activeFile ?? ""}
						onValueChange={(v) => v && void store.openDesign(tab, String(v))}
					>
						<SelectTrigger size="sm" className="h-7 max-w-52 min-w-28 font-mono text-xs" aria-label="Design file">
							<SelectValue />
						</SelectTrigger>
						<SelectContent alignItemWithTrigger={false}>
							<SelectGroup>
								{fileItems.map((it) => (
									<SelectItem key={it.value || "__none"} value={it.value} disabled={!it.value}>
										{it.label}
									</SelectItem>
								))}
							</SelectGroup>
						</SelectContent>
					</Select>

					<HoverTooltip>
						<TooltipTrigger render={<Button variant="ghost" size="icon-xs" data-action="design-new" aria-label="New blank design" onClick={() => void createBlank()} />}><PlusIcon /></TooltipTrigger>
						<TooltipContent>New blank design</TooltipContent>
					</HoverTooltip>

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

					<Select
						items={presetItems}
						value={preset}
						onValueChange={(v) => v && void store.updateDesign(tab, { preset: v as DesignPreset })}
					>
						<SelectTrigger size="sm" className="h-7 w-36 text-xs" aria-label="Artboard size preset">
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

					<ButtonGroup>
						<HoverTooltip>
							<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Zoom out" onClick={() => zoomToCenter(Math.round((zoomRef.current / 1.15) * 100) / 100)} />}><ZoomOutIcon /></TooltipTrigger>
							<TooltipContent>Zoom out</TooltipContent>
						</HoverTooltip>
						<HoverTooltip>
							<TooltipTrigger render={<Button variant="ghost" size="xs" data-slot="design-zoom" className="px-1.5 font-mono text-xs" onClick={fitZoom} />}>
								{Math.round(zoom * 100)}%
							</TooltipTrigger>
							<TooltipContent>Fit to view (two-finger pan & pinch to zoom)</TooltipContent>
						</HoverTooltip>
						<HoverTooltip>
							<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Zoom in" onClick={() => zoomToCenter(Math.round(zoomRef.current * 1.15 * 100) / 100)} />}><ZoomInIcon /></TooltipTrigger>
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
						<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Refresh design" onClick={() => (void refreshList(), activeFile && void loadBundle(activeFile, false))} />}><RotateCwIcon /></TooltipTrigger>
						<TooltipContent>Refresh</TooltipContent>
					</HoverTooltip>
					{activeFile ? (
						<>
							<HoverTooltip>
								<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Open HTML in Files" onClick={() => openInCode(activeFile)} />}><CodeXmlIcon /></TooltipTrigger>
								<TooltipContent>Edit HTML in Files</TooltipContent>
							</HoverTooltip>
							<HoverTooltip>
								<TooltipTrigger render={<Button variant="ghost" size="icon-xs" aria-label="Export standalone HTML" onClick={() => void exportHtml()} />}><DownloadIcon /></TooltipTrigger>
								<TooltipContent>Export standalone HTML</TooltipContent>
							</HoverTooltip>
						</>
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
			{/* Multi-artboard strip when several HTML designs exist */}
			{allFiles.length > 1 ? (
				<div className="flex flex-none items-center gap-1 overflow-x-auto border-b border-line-soft px-2.5 py-1">
					{allFiles.map((f) => {
						const count = tab.design.pins.filter((p) => p.file === f).length;
						return (
							<Button
								key={f}
								variant={f === activeFile ? "secondary" : "ghost"}
								size="xs"
								className="shrink-0 font-mono text-xs"
								onClick={() => void store.openDesign(tab, f)}
							>
								{f.split("/").pop()}
								{count ? <Badge variant="outline" className="ml-1 px-1 py-0 text-[10px]">{count}</Badge> : null}
							</Button>
						);
					})}
				</div>
			) : null}

			{/* Main split: Canvas + Inspector */}
			<div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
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
						<Empty className="m-auto max-w-md">
							<EmptyHeader>
								<EmptyMedia variant="icon"><PaletteIcon /></EmptyMedia>
								<EmptyTitle>Design canvas</EmptyTitle>
								<EmptyDescription>
									Create an HTML flyer, poster, slide, or webpage here—or ask the agent to design one and open it automatically.
								</EmptyDescription>
							</EmptyHeader>
							<EmptyContent className="flex flex-wrap justify-center gap-2">
								<Button size="sm" onClick={() => void createBlank("flyer-a4")}>
									<PlusIcon data-icon="inline-start" />
									New A4 Flyer
								</Button>
								<Button size="sm" variant="outline" onClick={() => void createBlank("desktop")}>
									New Webpage
								</Button>
								<Button
									size="sm"
									variant="outline"
									onClick={() => void store.submit(tab, "Design a clean modern launch flyer in designs/flyer.html (A4 format with :root CSS theme tokens) and open it in the design pane.")}
								>
									<SparklesIcon data-icon="inline-start" />
									Ask agent for a flyer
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
								<EmptyTitle>Could not load {activeFile}</EmptyTitle>
								<EmptyDescription>{loadError}</EmptyDescription>
							</EmptyHeader>
							<EmptyContent>
								<Button size="sm" variant="outline" onClick={() => activeFile && void loadBundle(activeFile, true)}>
									Try again
								</Button>
							</EmptyContent>
						</Empty>
					) : (
						<div
							ref={setCanvasEl}
							data-slot="design-canvas"
							onPointerDown={onCanvasPointerDown}
							onPointerMove={onCanvasPointerMove}
							onPointerUp={endCanvasPan}
							onPointerCancel={endCanvasPan}
							className={cn(
								"relative min-h-0 min-w-0 flex-1 overflow-hidden select-none touch-none",
								draggingPan ? "cursor-grabbing" : spaceHeld ? "cursor-grab" : "",
							)}
						>
							<div
								data-slot="design-stage"
								style={{
									transform: `translate3d(${pan.x}px, ${pan.y}px, 0)`,
									transformOrigin: "0 0",
								}}
								className="absolute top-0 left-0 will-change-transform"
							>
								<div
									style={{ width: `${Math.round(artboardSize.width * zoom)}px` }}
									className="pointer-events-none absolute bottom-full left-0 mb-2 flex items-center justify-between gap-2 px-0.5 text-xs text-muted-foreground"
								>
									<span className="truncate font-mono">{meta.label ? `${meta.label} · ${activeFile}` : activeFile}</span>
									<span className="shrink-0 font-mono">
										{artboardSize.width}×{artboardSize.height}
									</span>
								</div>
								<div
									style={{
										width: `${Math.round(artboardSize.width * zoom)}px`,
										height: `${Math.round(artboardSize.height * zoom)}px`,
									}}
									className="relative overflow-hidden rounded-lg border bg-white shadow-sm"
								>
									<iframe
										ref={frameRef}
										src="design.html"
										title={activeFile ?? "Design artboard"}
										sandbox="allow-scripts"
										style={{
											width: `${artboardSize.width}px`,
											height: `${artboardSize.height}px`,
											transform: `scale(${zoom})`,
											transformOrigin: "top left",
										}}
										className="block border-0 bg-white"
									/>
									{draggingPan || spaceHeld ? <div className="absolute inset-0 z-10" /> : null}
								</div>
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
		</SideSheet>
	);
}
