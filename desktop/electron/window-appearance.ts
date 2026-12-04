// Window backdrop material and surface opacity for the desktop app (Settings > General).
// Pure data and rules, with no Electron or DOM imports so both main.ts, the page and tests use it directly.

export type MacMaterial = "none" | "under-window" | "sidebar" | "hud";
export type WinMaterial = "none" | "mica" | "acrylic";
export type LinuxMaterial = "none" | "transparent";
export type WindowMaterial = MacMaterial | WinMaterial | LinuxMaterial;

export interface WindowAppearance {
	/** Native OS backdrop behind translucent surfaces, or "none" for a solid opaque window. */
	material: WindowMaterial;
	/** Surface opacity (0.4 .. 1): thins panel and chrome backgrounds over the backdrop while text and dialogs stay solid. */
	opacity: number;
}

/** What the desktop window running this page supports for backdrop translucency. */
export interface WindowAppearanceSupport {
	/** True when switching material applies immediately to open windows (macOS, Windows); false when a new window is needed (Linux). */
	live: boolean;
	/** Whether this BrowserWindow currently has a transparent/material backing (matters on Linux where `transparent` is constructor-only). */
	active: boolean;
}

export interface MaterialOption {
	value: WindowMaterial;
	label: string;
	about: string;
}

export const MIN_OPACITY = 0.4;
export const MAX_OPACITY = 1;

export const MAC_MATERIALS: readonly MaterialOption[] = [
	{ value: "none", label: "Off", about: "Solid window background." },
	{ value: "under-window", label: "Subtle", about: "Light frosted blur behind the window." },
	{ value: "sidebar", label: "Medium", about: "Balanced frosted blur (macOS default)." },
	{ value: "hud", label: "Strong", about: "Heavy frosted glass." },
];

export const WIN_MATERIALS: readonly MaterialOption[] = [
	{ value: "none", label: "Off", about: "Solid window background." },
	{ value: "mica", label: "Mica", about: "Subtle desktop-tinted backdrop (Windows 11)." },
	{ value: "acrylic", label: "Acrylic", about: "Frosted blur of what lies behind the window (Windows 11)." },
];

export const LINUX_MATERIALS: readonly MaterialOption[] = [
	{ value: "none", label: "Off", about: "Solid window background." },
	{ value: "transparent", label: "Transparent", about: "Alpha-capable window; your compositor supplies the blur." },
];

/** Maps retired OS material ids to their closest current preset so older prefs.json files upgrade cleanly. */
const LEGACY_MATERIALS: Record<string, WindowMaterial> = {
	popover: "sidebar",
	"fullscreen-ui": "hud",
	tabbed: "mica",
};

/** The backdrop options available on a platform (empty on platforms without desktop windows). */
export function materialsFor(platform: string): readonly MaterialOption[] {
	if (platform === "darwin") return MAC_MATERIALS;
	if (platform === "win32") return WIN_MATERIALS;
	if (platform === "linux") return LINUX_MATERIALS;
	return [];
}

/** Default window appearance for a platform: macOS keeps its classic sidebar vibrancy; Windows and Linux start solid. */
export function defaultAppearance(platform: string): WindowAppearance {
	return { material: platform === "darwin" ? "sidebar" : "none", opacity: 1 };
}

/** Clamps a raw opacity into [MIN_OPACITY, MAX_OPACITY] with two decimal places. */
export function cleanOpacity(raw: unknown, fallback = 1): number {
	const n = typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
	const clamped = Math.min(MAX_OPACITY, Math.max(MIN_OPACITY, n));
	return Math.round(clamped * 100) / 100;
}

/**
 * Layer alpha for inner panes sitting over the window chrome (`--side`, ~88% alpha scaled by `opacity`):
 * solves `c + p * (1 - c) = opacity` so the composited pane hits the requested opacity continuously
 * from 100% (solid panes over frosted chrome) down to 40% without double-stacking into near-opaque.
 */
export function paneOpacityFor(opacity: number): number {
	const o = cleanOpacity(opacity, 1);
	if (o >= 1) return 1;
	const chrome = 0.88 * o;
	return Math.round(((o - chrome) / (1 - chrome)) * 1000) / 1000;
}

/**
 * Validates and normalizes a persisted or IPC-supplied appearance object for `platform`.
 * Unknown or cross-platform materials fall back to `base` (or the platform default).
 */
export function cleanAppearance(raw: unknown, platform: string, base?: WindowAppearance): WindowAppearance {
	const fallback = base ?? defaultAppearance(platform);
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ...fallback };
	const r = raw as Record<string, unknown>;
	const allowed = materialsFor(platform);
	const mapped = typeof r.material === "string" ? (LEGACY_MATERIALS[r.material] ?? r.material) : undefined;
	const material = mapped && allowed.some((m) => m.value === mapped) ? (mapped as WindowMaterial) : fallback.material;
	const opacity = "opacity" in r ? cleanOpacity(r.opacity, fallback.opacity) : fallback.opacity;
	return { material, opacity };
}

export const isTranslucentMaterial = (material: WindowMaterial): boolean => material !== "none";

export interface WindowInitAppearance {
	backgroundColor?: string;
	vibrancy?: Exclude<MacMaterial, "none">;
	visualEffectState?: "followWindow";
	backgroundMaterial?: Exclude<WinMaterial, "none">;
	transparent?: boolean;
}

/**
 * BrowserWindow constructor options for the chosen appearance on `platform`.
 * On Windows with a material active, `backgroundColor` is omitted so Electron hands the window a
 * transparent backing for DWM; passing an alpha hex without `transparent: true` is treated as opaque.
 */
export function windowInitAppearance(platform: string, appearance: WindowAppearance, solidBg: string): WindowInitAppearance {
	if (platform === "darwin") {
		if (appearance.material !== "none" && MAC_MATERIALS.some((m) => m.value === appearance.material)) {
			return { vibrancy: appearance.material as Exclude<MacMaterial, "none">, visualEffectState: "followWindow", backgroundColor: "#00000000" };
		}
		return { backgroundColor: solidBg };
	}
	if (platform === "win32") {
		if (appearance.material !== "none" && WIN_MATERIALS.some((m) => m.value === appearance.material)) {
			return { backgroundMaterial: appearance.material as Exclude<WinMaterial, "none"> };
		}
		return { backgroundColor: solidBg };
	}
	if (platform === "linux") {
		if (appearance.material === "transparent") return { transparent: true, backgroundColor: "#00000000" };
		return { backgroundColor: solidBg };
	}
	return { backgroundColor: solidBg };
}

export interface LiveAppearanceWindow {
	setBackgroundColor(color: string): void;
	setVibrancy(type: Exclude<MacMaterial, "none"> | null): void;
	setBackgroundMaterial(material: WinMaterial): void;
}

/**
 * Applies `appearance` (and the window's theme solid color) to an already-open BrowserWindow.
 * On Linux `transparent` is constructor-only, so `windowTransparent` reflects what the window was opened with.
 */
export function applyLiveAppearance(win: LiveAppearanceWindow, platform: string, appearance: WindowAppearance, solidBg: string, windowTransparent = false): void {
	if (platform === "darwin") {
		if (appearance.material !== "none" && MAC_MATERIALS.some((m) => m.value === appearance.material)) {
			win.setBackgroundColor("#00000000");
			win.setVibrancy(appearance.material as Exclude<MacMaterial, "none">);
		} else {
			win.setVibrancy(null);
			win.setBackgroundColor(solidBg);
		}
		return;
	}
	if (platform === "win32") {
		if (appearance.material !== "none" && WIN_MATERIALS.some((m) => m.value === appearance.material)) {
			win.setBackgroundMaterial(appearance.material as Exclude<WinMaterial, "none">);
		} else {
			// Electron resets the window backing to white when switching back to "none": restore the theme color right after.
			win.setBackgroundMaterial("none");
			win.setBackgroundColor(solidBg);
		}
		return;
	}
	win.setBackgroundColor(platform === "linux" && windowTransparent ? "#00000000" : solidBg);
}
