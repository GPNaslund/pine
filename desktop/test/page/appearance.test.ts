// Window translucency store contract: persists material & opacity via prefs, drives root CSS state,
// and reports reopen requirement on Linux where BrowserWindow.transparent is constructor-only.
import assert from "node:assert/strict";
import { test } from "node:test";
import { openPage } from "../support/page.ts";

test("window appearance persists material and opacity and updates root translucency state", async (t) => {
	let p = await openPage({
		agents: { main: {} },
		platform: "darwin",
		windowAppearance: { live: true, active: true },
	});
	t.after(() => p.close());

	assert.equal(p.store.translucent, true);
	assert.deepEqual(p.store.appearance, { material: "sidebar", opacity: 1 });
	assert.equal(document.documentElement.dataset.translucent, "true");
	assert.equal(document.documentElement.style.getPropertyValue("--window-opacity"), "1");

	// Preview updates immediately without persisting to bridge prefs.
	p.store.previewAppearance({ opacity: 0.85 });
	assert.equal(p.store.appearance.opacity, 0.85);
	assert.equal(document.documentElement.style.getPropertyValue("--window-opacity"), "0.85");
	assert.ok(Number(document.documentElement.style.getPropertyValue("--pane-opacity")) < 0.5);
	assert.equal(p.prefs().appearance, undefined);

	// Commit persists both material and opacity across reload.
	await p.store.setAppearance({ material: "hud", opacity: 0.85 });
	assert.deepEqual(p.prefs().appearance, { material: "hud", opacity: 0.85 });
	p = await p.reload();
	assert.deepEqual(p.store.appearance, { material: "hud", opacity: 0.85 });
	assert.equal(p.store.translucent, true);
	assert.equal(document.documentElement.style.getPropertyValue("--window-opacity"), "0.85");

	// Turning backdrop off clears translucency on the root element.
	await p.store.setAppearance({ material: "none" });
	assert.equal(p.store.translucent, false);
	assert.equal(document.documentElement.dataset.translucent, undefined);
	assert.equal(document.documentElement.style.getPropertyValue("--window-opacity"), "");
	assert.equal(document.documentElement.style.getPropertyValue("--pane-opacity"), "");
});

test("Linux non-live transparency flags reopen needed without turning an opaque window transparent", async (t) => {
	const p = await openPage({
		agents: { main: {} },
		platform: "linux",
		windowAppearance: { live: false, active: false },
	});
	t.after(() => p.close());

	assert.equal(p.store.translucent, false);
	assert.equal(p.store.appearanceNeedsReopen, false);

	await p.store.setAppearance({ material: "transparent", opacity: 0.85 });
	assert.deepEqual(p.prefs().appearance, { material: "transparent", opacity: 0.85 });
	assert.equal(p.store.appearanceNeedsReopen, true);
	assert.equal(p.store.translucent, false);
	assert.equal(document.documentElement.dataset.translucent, undefined);
});

test("non-desktop clients without windowAppearance stay opaque", async (t) => {
	const p = await openPage({
		agents: { main: {} },
		platform: "web",
	});
	t.after(() => p.close());

	assert.equal(p.store.translucent, false);
	assert.equal(document.documentElement.dataset.translucent, undefined);
});
