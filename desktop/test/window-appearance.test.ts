// Window backdrop material and surface opacity rules (desktop/electron/window-appearance.ts):
// defaults, validation, cross-platform BrowserWindow options, and live window updates.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
	applyLiveAppearance,
	cleanAppearance,
	cleanOpacity,
	defaultAppearance,
	MAX_OPACITY,
	MIN_OPACITY,
	materialsFor,
	paneOpacityFor,
	windowInitAppearance,
	type LiveAppearanceWindow,
} from "../electron/window-appearance.ts";

test("platform defaults keep macOS sidebar vibrancy and start solid elsewhere", () => {
	assert.deepEqual(defaultAppearance("darwin"), { material: "sidebar", opacity: 1 });
	assert.deepEqual(defaultAppearance("win32"), { material: "none", opacity: 1 });
	assert.deepEqual(defaultAppearance("linux"), { material: "none", opacity: 1 });
	assert.equal(materialsFor("web").length, 0);
});

test("cleanOpacity clamps and rounds to two decimals", () => {
	assert.equal(cleanOpacity(0.85), 0.85);
	assert.equal(cleanOpacity(0.1), MIN_OPACITY);
	assert.equal(cleanOpacity(2), MAX_OPACITY);
	assert.equal(cleanOpacity(0.854), 0.85);
	assert.equal(cleanOpacity(Number.NaN, 0.9), 0.9);
	assert.equal(cleanOpacity("0.5", 0.9), 0.9);
});

test("cleanAppearance rejects unknown or cross-platform materials and upgrades legacy presets", () => {
	assert.deepEqual(cleanAppearance({ material: "hud", opacity: 0.85 }, "darwin"), { material: "hud", opacity: 0.85 });
	assert.deepEqual(cleanAppearance({ material: "popover", opacity: 0.85 }, "darwin"), { material: "sidebar", opacity: 0.85 });
	assert.deepEqual(cleanAppearance({ material: "fullscreen-ui", opacity: 0.85 }, "darwin"), { material: "hud", opacity: 0.85 });
	assert.deepEqual(cleanAppearance({ material: "tabbed", opacity: 0.85 }, "win32"), { material: "mica", opacity: 0.85 });
	// Windows material on macOS falls back to macOS default material while keeping valid opacity.
	assert.deepEqual(cleanAppearance({ material: "acrylic", opacity: 0.8 }, "darwin"), { material: "sidebar", opacity: 0.8 });
	// macOS material on Windows falls back to Windows default ("none").
	assert.deepEqual(cleanAppearance({ material: "hud", opacity: 0.8 }, "win32"), { material: "none", opacity: 0.8 });
	assert.deepEqual(cleanAppearance({ material: "acrylic", opacity: 0.75 }, "win32"), { material: "acrylic", opacity: 0.75 });
	assert.deepEqual(cleanAppearance({ material: "transparent", opacity: 0.85 }, "linux"), { material: "transparent", opacity: 0.85 });
	assert.deepEqual(cleanAppearance(null, "darwin"), { material: "sidebar", opacity: 1 });
});

test("paneOpacityFor composites over chrome to the requested opacity", () => {
	assert.equal(paneOpacityFor(1), 1);
	for (const target of [0.85, 0.7, 0.5, 0.4]) {
		const chrome = 0.88 * target;
		const pane = paneOpacityFor(target);
		const combined = chrome + pane * (1 - chrome);
		assert.ok(Math.abs(combined - target) < 0.002, `target ${target} got combined ${combined}`);
	}
});

test("windowInitAppearance sets OS-correct BrowserWindow options", () => {
	assert.deepEqual(windowInitAppearance("darwin", { material: "hud", opacity: 0.85 }, "#1b1e28"), {
		vibrancy: "hud",
		visualEffectState: "followWindow",
		backgroundColor: "#00000000",
	});
	assert.deepEqual(windowInitAppearance("darwin", { material: "none", opacity: 1 }, "#1b1e28"), {
		backgroundColor: "#1b1e28",
	});
	// Windows omits backgroundColor when a material is active so Electron provides a transparent backing.
	const winGlass = windowInitAppearance("win32", { material: "acrylic", opacity: 0.85 }, "#1b1e28");
	assert.deepEqual(winGlass, { backgroundMaterial: "acrylic" });
	assert.equal("backgroundColor" in winGlass, false);
	assert.deepEqual(windowInitAppearance("win32", { material: "none", opacity: 1 }, "#1b1e28"), {
		backgroundColor: "#1b1e28",
	});
	assert.deepEqual(windowInitAppearance("linux", { material: "transparent", opacity: 0.85 }, "#1b1e28"), {
		transparent: true,
		backgroundColor: "#00000000",
	});
	assert.deepEqual(windowInitAppearance("linux", { material: "none", opacity: 1 }, "#1b1e28"), {
		backgroundColor: "#1b1e28",
	});
});

test("applyLiveAppearance updates vibrancy, restores solid backing on Windows, and respects Linux constructor state", () => {
	const log: string[] = [];
	const win: LiveAppearanceWindow = {
		setBackgroundColor: (c) => void log.push(`bg:${c}`),
		setVibrancy: (v) => void log.push(`vib:${v}`),
		setBackgroundMaterial: (m) => void log.push(`mat:${m}`),
	};

	applyLiveAppearance(win, "darwin", { material: "under-window", opacity: 0.85 }, "#1b1e28");
	assert.deepEqual(log.splice(0), ["bg:#00000000", "vib:under-window"]);

	applyLiveAppearance(win, "darwin", { material: "none", opacity: 1 }, "#1b1e28");
	assert.deepEqual(log.splice(0), ["vib:null", "bg:#1b1e28"]);

	applyLiveAppearance(win, "win32", { material: "mica", opacity: 0.9 }, "#1b1e28");
	assert.deepEqual(log.splice(0), ["mat:mica"]);

	// Returning Windows to "none" must restore the theme's solid color after Electron resets backing to white.
	applyLiveAppearance(win, "win32", { material: "none", opacity: 1 }, "#1b1e28");
	assert.deepEqual(log.splice(0), ["mat:none", "bg:#1b1e28"]);

	// Linux never turns an opaque window transparent mid-flight.
	applyLiveAppearance(win, "linux", { material: "transparent", opacity: 0.85 }, "#1b1e28", false);
	assert.deepEqual(log.splice(0), ["bg:#1b1e28"]);

	applyLiveAppearance(win, "linux", { material: "transparent", opacity: 0.85 }, "#1b1e28", true);
	assert.deepEqual(log.splice(0), ["bg:#00000000"]);
});
