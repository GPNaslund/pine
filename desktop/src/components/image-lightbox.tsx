import { RotateCcwIcon, ZoomInIcon, ZoomOutIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import { clampZoom, MAX_ZOOM, MIN_ZOOM, stepZoom, toggleZoom, zoomScrollOffset } from "@/lib/lightbox";
import { cn } from "@/lib/utils";

interface Size {
	w: number;
	h: number;
}

interface ZoomAnchor {
	contentBefore: Size;
	viewportBefore: Size;
	scrollBefore: { x: number; y: number };
	focal: { x: number; y: number };
	recenter: boolean;
}

export interface LightboxDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	src: string;
	alt?: string;
	title?: string;
	/** Draw a bordered background surface behind transparent diagrams (e.g. Mermaid SVGs). */
	surface?: boolean;
	onContextMenu?: React.MouseEventHandler<HTMLImageElement>;
}

function touchDistance(a: Touch, b: Touch): number {
	return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

/**
 * Controlled zoomable, pannable lightbox dialog for images and diagrams.
 *
 * Uses `inset-0 m-auto` instead of DialogContent's `left-1/2 -translate-x-1/2` so `w-fit`
 * is never clamped to the 50vw inset-modified containing block on mobile or desktop.
 * Expands to fill the viewport whenever zoomed above 100% so wide images have full room to pan.
 */
export function LightboxDialog({ open, onOpenChange, src, alt = "", title, surface = false, onContextMenu }: LightboxDialogProps) {
	const [zoom, setZoom] = useState(1);
	const [baseSize, setBaseSize] = useState<Size | null>(null);
	const [dragging, setDragging] = useState(false);
	const [viewportEl, setViewportEl] = useState<HTMLElement | null>(null);

	const imgRef = useRef<HTMLImageElement>(null);
	const zoomRef = useRef(zoom);
	const baseSizeRef = useRef(baseSize);
	const pendingAnchorRef = useRef<ZoomAnchor | null>(null);
	const dragRef = useRef<{ pointerId: number; startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null);
	const lastTouchToggleRef = useRef(0);

	zoomRef.current = zoom;
	baseSizeRef.current = baseSize;

	const setScrollAreaRef = useCallback((node: HTMLDivElement | null) => {
		setViewportEl(node?.querySelector<HTMLElement>("[data-slot=scroll-area-viewport]") ?? null);
	}, []);

	// Reset zoom whenever the dialog opens, closes, or switches image.
	useEffect(() => {
		setZoom(1);
		setBaseSize(null);
		setDragging(false);
		pendingAnchorRef.current = null;
	}, [open, src]);

	const applyZoom = useCallback(
		(nextRaw: number, focalClient?: { x: number; y: number }) => {
			const next = clampZoom(nextRaw);
			const prev = zoomRef.current;
			if (Math.abs(next - prev) < 0.001) return;

			const vp = viewportEl;
			const img = imgRef.current;

			// Capture the CSS fit-to-viewport dimensions right before leaving 100%.
			if (Math.abs(prev - 1) < 0.001 && !baseSizeRef.current && img) {
				const rect = img.getBoundingClientRect();
				if (rect.width > 0 && rect.height > 0) {
					const measured = { w: rect.width, h: rect.height };
					baseSizeRef.current = measured;
					setBaseSize(measured);
				}
			}

			if (vp && img) {
				const vpRect = vp.getBoundingClientRect();
				const fx = focalClient ? focalClient.x - vpRect.left : vp.clientWidth / 2;
				const fy = focalClient ? focalClient.y - vpRect.top : vp.clientHeight / 2;
				const expanding = prev <= 1 && next > 1;
				pendingAnchorRef.current = {
					contentBefore: { w: img.offsetWidth, h: img.offsetHeight },
					viewportBefore: { w: vp.clientWidth, h: vp.clientHeight },
					scrollBefore: { x: vp.scrollLeft, y: vp.scrollTop },
					focal: { x: fx, y: fy },
					recenter: expanding || !focalClient,
				};
			}

			if (Math.abs(next - 1) < 0.001) {
				baseSizeRef.current = null;
				setBaseSize(null);
				setZoom(1);
			} else {
				setZoom(next);
			}
		},
		[viewportEl],
	);

	// Restore focal-point scroll offset synchronously after zoom changes resize the image/dialog.
	useLayoutEffect(() => {
		const anchor = pendingAnchorRef.current;
		const vp = viewportEl;
		const img = imgRef.current;
		if (!anchor || !vp || !img) return;
		pendingAnchorRef.current = null;
		const pad = surface ? 32 : 0;
		vp.scrollLeft = zoomScrollOffset({
			contentBefore: anchor.contentBefore.w + pad,
			contentAfter: img.offsetWidth + pad,
			viewportBefore: anchor.viewportBefore.w,
			viewportAfter: vp.clientWidth,
			scrollBefore: anchor.scrollBefore.x,
			focalInViewport: anchor.focal.x,
			recenter: anchor.recenter,
		});
		vp.scrollTop = zoomScrollOffset({
			contentBefore: anchor.contentBefore.h + pad,
			contentAfter: img.offsetHeight + pad,
			viewportBefore: anchor.viewportBefore.h,
			viewportAfter: vp.clientHeight,
			scrollBefore: anchor.scrollBefore.y,
			focalInViewport: anchor.focal.y,
			recenter: anchor.recenter,
		});
	}, [zoom, baseSize, viewportEl, surface]);

	// Trackpad / Ctrl+wheel zoom and mobile two-finger pinch + double-tap zoom.
	useEffect(() => {
		if (!open || !viewportEl) return;

		let pinch: { startDist: number; startZoom: number } | null = null;
		let tapStart: { x: number; y: number; moved: boolean } | null = null;
		let lastTap: { x: number; y: number; at: number } | null = null;

		const onWheel = (e: WheelEvent) => {
			if (!e.ctrlKey && !e.metaKey) return;
			e.preventDefault();
			const factor = Math.exp(-e.deltaY * 0.01);
			applyZoom(zoomRef.current * factor, { x: e.clientX, y: e.clientY });
		};

		const onTouchStart = (e: TouchEvent) => {
			if (e.touches.length === 2) {
				const dist = touchDistance(e.touches[0], e.touches[1]);
				if (dist > 0) pinch = { startDist: dist, startZoom: zoomRef.current };
				tapStart = null;
				lastTap = null;
			} else if (e.touches.length === 1) {
				tapStart = { x: e.touches[0].clientX, y: e.touches[0].clientY, moved: false };
			}
		};

		const onTouchMove = (e: TouchEvent) => {
			if (e.touches.length === 2 && pinch) {
				e.preventDefault();
				const dist = touchDistance(e.touches[0], e.touches[1]);
				const midX = (e.touches[0].clientX + e.touches[1].clientX) / 2;
				const midY = (e.touches[0].clientY + e.touches[1].clientY) / 2;
				applyZoom(pinch.startZoom * (dist / pinch.startDist), { x: midX, y: midY });
			} else if (e.touches.length === 1 && tapStart && !tapStart.moved) {
				if (Math.hypot(e.touches[0].clientX - tapStart.x, e.touches[0].clientY - tapStart.y) > 10) {
					tapStart.moved = true;
				}
			}
		};

		const onTouchEnd = (e: TouchEvent) => {
			if (e.touches.length < 2) pinch = null;
			if (e.touches.length === 0 && tapStart && !tapStart.moved && e.changedTouches.length === 1) {
				const t = e.changedTouches[0];
				const now = Date.now();
				if (lastTap && now - lastTap.at < 300 && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < 36) {
					e.preventDefault();
					lastTap = null;
					lastTouchToggleRef.current = now;
					applyZoom(toggleZoom(zoomRef.current), { x: t.clientX, y: t.clientY });
				} else {
					lastTap = { x: t.clientX, y: t.clientY, at: now };
				}
				tapStart = null;
			}
		};

		viewportEl.addEventListener("wheel", onWheel, { passive: false });
		viewportEl.addEventListener("touchstart", onTouchStart, { passive: true });
		viewportEl.addEventListener("touchmove", onTouchMove, { passive: false });
		viewportEl.addEventListener("touchend", onTouchEnd, { passive: false });
		return () => {
			viewportEl.removeEventListener("wheel", onWheel);
			viewportEl.removeEventListener("touchstart", onTouchStart);
			viewportEl.removeEventListener("touchmove", onTouchMove);
			viewportEl.removeEventListener("touchend", onTouchEnd);
		};
	}, [open, viewportEl, applyZoom]);

	// Keyboard zoom shortcuts (+, -, 0) while the dialog is open.
	useEffect(() => {
		if (!open) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.altKey) return;
			if (e.key === "+" || e.key === "=") {
				e.preventDefault();
				applyZoom(stepZoom(zoomRef.current, "in"));
			} else if (e.key === "-" || e.key === "_") {
				e.preventDefault();
				applyZoom(stepZoom(zoomRef.current, "out"));
			} else if (e.key === "0") {
				e.preventDefault();
				applyZoom(1);
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [open, applyZoom]);

	const onPointerDown: React.PointerEventHandler<HTMLDivElement> = (e) => {
		if (e.pointerType !== "mouse" || e.button !== 0 || zoom <= 1 || !viewportEl) return;
		e.preventDefault();
		e.currentTarget.setPointerCapture(e.pointerId);
		dragRef.current = {
			pointerId: e.pointerId,
			startX: e.clientX,
			startY: e.clientY,
			scrollLeft: viewportEl.scrollLeft,
			scrollTop: viewportEl.scrollTop,
		};
		setDragging(true);
	};

	const onPointerMove: React.PointerEventHandler<HTMLDivElement> = (e) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== e.pointerId || !viewportEl) return;
		viewportEl.scrollLeft = drag.scrollLeft - (e.clientX - drag.startX);
		viewportEl.scrollTop = drag.scrollTop - (e.clientY - drag.startY);
	};

	const endDrag: React.PointerEventHandler<HTMLDivElement> = (e) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== e.pointerId) return;
		dragRef.current = null;
		setDragging(false);
	};

	const onDoubleClick: React.MouseEventHandler<HTMLDivElement> = (e) => {
		// Ignore synthetic dblclick fired right after a touch double-tap.
		if (Date.now() - lastTouchToggleRef.current < 400) return;
		applyZoom(toggleZoom(zoomRef.current), { x: e.clientX, y: e.clientY });
	};

	const expanded = zoom > 1;
	const heading = title ?? (alt || "Picture");
	const imgStyle = baseSize && Math.abs(zoom - 1) >= 0.001 ? { width: Math.round(baseSize.w * zoom), height: Math.round(baseSize.h * zoom) } : undefined;

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogContent
				className={cn(
					"inset-0 m-auto flex translate-x-0 translate-y-0 flex-col gap-2 p-2 sm:p-3",
					expanded
						? "h-[calc(100dvh-1.5rem)] w-[calc(100vw-1rem)] max-w-none sm:h-[calc(100dvh-2rem)] sm:w-[calc(100vw-2rem)] sm:max-w-none"
						: "h-fit max-h-[calc(100dvh-1.5rem)] w-fit min-w-64 max-w-[calc(100vw-1rem)] sm:max-h-[calc(100dvh-2rem)] sm:max-w-[calc(100vw-2rem)]",
				)}
			>
				<DialogHeader className="flex flex-row items-center justify-between gap-2 pe-9">
					<DialogTitle className="truncate text-sm font-medium">{heading}</DialogTitle>
					<div className="flex shrink-0 items-center gap-1">
						<Button variant="ghost" size="icon-xs" aria-label="Zoom out" title="Zoom out" disabled={zoom <= MIN_ZOOM + 0.001} onClick={() => applyZoom(stepZoom(zoom, "out"))}>
							<ZoomOutIcon />
						</Button>
						<span className="min-w-10 text-center font-mono text-xs tabular-nums text-muted-foreground">{Math.round(zoom * 100)}%</span>
						<Button variant="ghost" size="icon-xs" aria-label="Zoom in" title="Zoom in" disabled={zoom >= MAX_ZOOM - 0.001} onClick={() => applyZoom(stepZoom(zoom, "in"))}>
							<ZoomInIcon />
						</Button>
						<Button variant="ghost" size="icon-xs" aria-label="Reset zoom" title="Reset zoom" disabled={Math.abs(zoom - 1) < 0.001} onClick={() => applyZoom(1)}>
							<RotateCcwIcon />
						</Button>
					</div>
				</DialogHeader>
				<ScrollArea
					ref={setScrollAreaRef}
					className={cn(
						"min-h-0 min-w-0 flex-1 overflow-hidden rounded-md *:data-[slot=scroll-area-viewport]:touch-pan-x *:data-[slot=scroll-area-viewport]:touch-pan-y",
						surface && "border bg-background",
					)}
				>
					<div
						className={cn(
							"flex min-h-full min-w-full",
							surface && "p-4",
							zoom > 1 ? (dragging ? "cursor-grabbing" : "cursor-grab") : "cursor-zoom-in",
						)}
						onDoubleClick={onDoubleClick}
						onPointerDown={onPointerDown}
						onPointerMove={onPointerMove}
						onPointerUp={endDrag}
						onPointerCancel={endDrag}
					>
						<img
							ref={imgRef}
							src={src}
							alt={alt}
							draggable={false}
							style={imgStyle}
							onContextMenu={onContextMenu}
							className={cn(
								"m-auto block shrink-0 rounded-md select-none",
								imgStyle
									? "max-w-none"
									: surface
										? "h-auto w-auto max-h-[calc(100dvh-7.25rem)] max-w-[calc(100vw-4.25rem)] object-contain sm:max-h-[calc(100dvh-8.25rem)] sm:max-w-[calc(100vw-5.75rem)]"
										: "h-auto w-auto max-h-[calc(100dvh-5rem)] max-w-[calc(100vw-2rem)] object-contain sm:max-h-[calc(100dvh-6rem)] sm:max-w-[calc(100vw-3.5rem)]",
							)}
						/>
					</div>
					<ScrollBar orientation="horizontal" />
				</ScrollArea>
			</DialogContent>
		</Dialog>
	);
}

/** Clickable image that opens enlarged in a zoomable lightbox dialog. */
export function ImageLightboxTrigger({
	src,
	alt = "",
	ariaLabel,
	draggable,
	imageClassName,
	onContextMenu,
}: {
	src: string;
	alt?: string;
	ariaLabel?: string;
	draggable?: boolean;
	imageClassName?: string;
	onContextMenu?: React.MouseEventHandler<HTMLImageElement>;
}) {
	const [open, setOpen] = useState(false);
	return (
		<>
			<button
				type="button"
				aria-label={ariaLabel || (alt ? `Enlarge ${alt}` : "Enlarge picture")}
				className="block max-w-full cursor-zoom-in rounded-md outline-none focus-visible:ring-1 focus-visible:ring-ring"
				onClick={() => setOpen(true)}
			>
				<img className={imageClassName} src={src} alt={alt} draggable={draggable} onContextMenu={onContextMenu} />
			</button>
			<LightboxDialog open={open} onOpenChange={setOpen} src={src} alt={alt} onContextMenu={onContextMenu} />
		</>
	);
}
