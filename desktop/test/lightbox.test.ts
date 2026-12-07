import assert from "node:assert/strict";
import { test } from "node:test";
import { clampZoom, DOUBLE_TAP_ZOOM, MAX_ZOOM, MIN_ZOOM, stepZoom, toggleZoom, ZOOM_STEPS, zoomScrollOffset } from "../src/lib/lightbox.ts";

test("clampZoom bounds finite values and falls back to 1 for non-finite input", () => {
	assert.equal(clampZoom(0.1), MIN_ZOOM);
	assert.equal(clampZoom(99), MAX_ZOOM);
	assert.equal(clampZoom(2.25), 2.25);
	assert.equal(clampZoom(Number.NaN), 1);
	assert.equal(clampZoom(Number.POSITIVE_INFINITY), 1);
});

test("stepZoom advances cleanly through discrete steps from both exact and continuous zoom levels", () => {
	let z: number = MIN_ZOOM;
	for (const expected of ZOOM_STEPS.slice(1)) {
		z = stepZoom(z, "in");
		assert.equal(z, expected);
	}
	assert.equal(stepZoom(MAX_ZOOM, "in"), MAX_ZOOM);

	// Continuous pinch value between 1.5 and 2 steps cleanly to 2 going in and 1.5 going out.
	assert.equal(stepZoom(1.73, "in"), 2);
	assert.equal(stepZoom(1.73, "out"), 1.5);
	assert.equal(stepZoom(MIN_ZOOM, "out"), MIN_ZOOM);
});

test("toggleZoom switches between fit (1x) and zoomed-in", () => {
	assert.equal(toggleZoom(1), DOUBLE_TAP_ZOOM);
	assert.equal(toggleZoom(0.75), DOUBLE_TAP_ZOOM);
	assert.equal(toggleZoom(1.5), 1);
	assert.equal(toggleZoom(DOUBLE_TAP_ZOOM), 1);
	assert.equal(toggleZoom(1, 3), 3);
});

test("zoomScrollOffset keeps the focal image point pinned during pinch/wheel zoom", () => {
	// Image at 716px in a 358px viewport, scrolled by 100px; user pinches at x = 250 from 2x to 3x (1074px).
	// Fraction along image: (100 + 250) / 716 = 0.4888268...
	const scrollAfter = zoomScrollOffset({
		contentBefore: 716,
		contentAfter: 1074,
		viewportBefore: 358,
		viewportAfter: 358,
		scrollBefore: 100,
		focalInViewport: 250,
		recenter: false,
	});
	// The pixel under x = 250 after zoom must match the same fraction of the enlarged image.
	assert.ok(Math.abs((scrollAfter + 250) / 1074 - 350 / 716) < 1e-6);
});

test("zoomScrollOffset centers the tapped region when expanding from fit-to-viewport to zoomed", () => {
	// Wide image on mobile: 358px at 1x, user double-taps near the middle-right (x = 250 -> u = 0.698).
	// Image grows to 895px (2.5x); scroll centers u in the 358px viewport.
	const scrollAfter = zoomScrollOffset({
		contentBefore: 358,
		contentAfter: 895,
		viewportBefore: 358,
		viewportAfter: 358,
		scrollBefore: 0,
		focalInViewport: 250,
		recenter: true,
	});
	const expected = (250 / 358) * 895 - 358 / 2;
	assert.ok(Math.abs(scrollAfter - expected) < 1e-6);
});

test("zoomScrollOffset clamps to [0, maxScroll] and returns 0 when content fits inside viewport", () => {
	// Tall expansion where wide image height (268px) still fits inside the expanded 760px viewport.
	assert.equal(
		zoomScrollOffset({
			contentBefore: 134,
			contentAfter: 268,
			viewportBefore: 134,
			viewportAfter: 760,
			scrollBefore: 0,
			focalInViewport: 67,
			recenter: true,
		}),
		0,
	);

	// Tapping far right edge clamps at maxScroll = 895 - 358 = 537.
	assert.equal(
		zoomScrollOffset({
			contentBefore: 358,
			contentAfter: 895,
			viewportBefore: 358,
			viewportAfter: 358,
			scrollBefore: 0,
			focalInViewport: 355,
			recenter: true,
		}),
		537,
	);
});
