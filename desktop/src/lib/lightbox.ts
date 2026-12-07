/** Discrete zoom levels for the image & diagram lightbox controls. */
export const ZOOM_STEPS = [0.5, 0.75, 1, 1.5, 2, 3, 4, 6] as const;

export const MIN_ZOOM = ZOOM_STEPS[0];
export const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1];
export const DOUBLE_TAP_ZOOM = 2.5;

/** Clamp a continuous zoom factor (pinch / wheel) to the supported bounds. */
export function clampZoom(zoom: number): number {
	if (!Number.isFinite(zoom)) return 1;
	return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

/** Move to the next discrete zoom step up or down from a possibly continuous zoom value. */
export function stepZoom(zoom: number, direction: "in" | "out"): number {
	const eps = 0.01;
	if (direction === "in") return ZOOM_STEPS.find((s) => s > zoom + eps) ?? MAX_ZOOM;
	for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) {
		if (ZOOM_STEPS[i] < zoom - eps) return ZOOM_STEPS[i];
	}
	return MIN_ZOOM;
}

/** Toggle between fit-to-viewport (1x) and zoomed-in on double-click / double-tap. */
export function toggleZoom(zoom: number, target = DOUBLE_TAP_ZOOM): number {
	return zoom > 1.05 ? 1 : clampZoom(target);
}

/**
 * Compute the scroll offset along one axis after a zoom change so the focal point
 * on the image stays under the pointer/pinch midpoint (or centers in the viewport
 * when the dialog itself expanded from fit-content to full viewport).
 */
export function zoomScrollOffset(input: {
	contentBefore: number;
	contentAfter: number;
	viewportBefore: number;
	viewportAfter: number;
	scrollBefore: number;
	focalInViewport: number;
	recenter: boolean;
}): number {
	const { contentBefore, contentAfter, viewportBefore, viewportAfter, scrollBefore, focalInViewport, recenter } = input;
	const maxScroll = Math.max(0, contentAfter - viewportAfter);
	if (maxScroll <= 0) return 0;
	const offsetBefore = Math.max(0, (viewportBefore - contentBefore) / 2);
	const u = contentBefore > 0 ? Math.min(1, Math.max(0, (scrollBefore + focalInViewport - offsetBefore) / contentBefore)) : 0.5;
	const offsetAfter = Math.max(0, (viewportAfter - contentAfter) / 2);
	const targetFocal = recenter ? viewportAfter / 2 : focalInViewport;
	return Math.min(maxScroll, Math.max(0, offsetAfter + u * contentAfter - targetFocal));
}
