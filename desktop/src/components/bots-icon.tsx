import { createLucideIcon } from "lucide-react";

/**
 * Several agents, drawn as lucide's `users` is: lucide's `bot` in front on the left, and a second bot head of the same
 * size behind it to the right, of which only the right part shows. The bot in front is `bot` scaled by 0.75 as a whole
 * (head, antenna, eyes in their places; the stroke stays 2, as lucide never scales it), without the side ears, which
 * would run into the bot behind. lucide has no such glyph; this one is made as lucide makes its icons (24 grid, the
 * stroke of the others), so it goes wherever a lucide icon goes, `data-icon` and the sizes stock parts give an svg
 * included.
 */
export const BotsIcon = createLucideIcon({
	name: "bots",
	size: 24,
	node: [
		// The bot in front: `bot` at 0.75 (head 12 x 9, rx 1.5), centred in height, on the left.
		["path", { d: "M8 9V6H5", key: "front-antenna" }],
		["rect", { width: "12", height: "9", x: "2", y: "9", rx: "1.5", key: "front-head" }],
		["path", { d: "M5.75 12.75v1.5", key: "front-eye-left" }],
		["path", { d: "M10.25 12.75v1.5", key: "front-eye-right" }],
		// The bot behind, 8 to the right: its top edge starts a stroke's width past the front head, as the arcs of
		// `users` do, then its right side and its bottom edge; its right eye shows.
		["path", { d: "M18 9h2.5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5H18", key: "back-head" }],
		["path", { d: "M18.25 12.75v1.5", key: "back-eye" }],
	],
});
