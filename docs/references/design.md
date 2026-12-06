# Design mode

Design mode adds a **Design** tab inside the Code panel for creating, inspecting, editing, and annotating HTML/CSS/JS designs (flyers, posters, slides, social cards, interactive prototypes, and web layouts) directly alongside your conversation.

## Opening Design mode

You can open Design mode in four ways:

- Click the **Design** tab in the Code panel (`⌥⌘B` / `Ctrl+Alt+B`).
- Type `/design` in the composer (or `/design path/to/file.html` to open or create a file, `/design folder` to switch folders, `/design off` to close it).
- Press `⇧⌘U` (`Ctrl+Shift+U` on Windows/Linux) or choose **Design** from the **View** menu.
- Click the **Design** button in the toolbar when viewing any `.html` file in the Code panel, or simply ask the agent in chat — agents know about Design, can see what is open, and create or edit files automatically.

Design mode is deliberate and tracks a persistent registry of opened designs per agent: switching to an agent that has never used Design stays on the empty state instead of auto-picking up unrelated `.html` files in its workspace. Designs you create, import, open from a folder, or ask an agent to open are saved in that agent's registry and can be reopened or removed from Design at any time.

## What you can do in the Design tab

- **Select and inspect elements**: click any element on the artboard (both static HTML and JavaScript-rendered elements, or in the **Layers** tree) to inspect its tag, CSS selector, source line range, classes, inline/computed styles, and dimensions.
- **Edit directly on disk**:
  - Edit text live from the **Style** inspector (updates immediately as you type) or double-click any text element directly on the artboard.
  - Drag any of the 8 symmetrical resize handles (`nw`, `n`, `ne`, `e`, `se`, `s`, `sw`, `w`) to resize elements.
  - Change typography, colors, spacing, border radius, border, opacity, alignment, and attributes (`href`, `src`, `alt`, `class`) live in the **Style** inspector.
  - Edit `:root` CSS custom properties (`--brand`, `--bg`, etc.) in the **Tokens** tab with color pickers and instant updates.
  - Move elements up/down among siblings, duplicate, delete, or undo/redo edits.
  - Every edit patches the original `.html` file surgically through the daemon's sandboxed file helper (so `/undo` and `git diff` stay clean).
- **Point out things to the agent**:
  - Switch to **Annotate** mode (or click **Pin** in the inspector) to drop numbered annotation pins on elements with notes describing what you want changed.
  - Selected elements and pinned notes appear as chips above the composer and are automatically shared with the agent:
    - The currently open design file, selected element (selector, source lines, snippet, key computed styles), and pin count are included in `<pine-note>` on every turn.
    - When you send a message (or hit Send with only pins), all pinned annotations are structured into your message and cleared once sent.
- **Presets, zoom, multi-artboard, and export**:
  - Switch between **Auto**, **Desktop** (`1440×900`), **Tablet** (`768×1024`), **Mobile** (`390×844`), **A4 Flyer** (`794×1123`), **US Letter** (`816×1056`), **Square Post** (`1080×1080`), **Story 9:16** (`1080×1920`), and **Slide 16:9** (`1280×720`).
  - Declare a document's native artboard size with `<meta name="pine-artboard" content="794x1123" data-label="A4 Flyer">`.
  - Keep multiple `.html` artboards open in the top strip and switch between them.
  - Export any design as a self-contained single-file `.html` with local CSS, images, and fonts inlined.

## Inspecting live pages in the Browser tab

In the Code panel's **Browser** tab, click the crosshair (**Inspect**) button in the toolbar to freeze the page and click any live DOM element. Pine inspects the element's selector, bounding box, text, and computed styles, syncs it as the active selection for the agent, and lets you pin notes to the composer just like in Design mode.

## The `design` tool

Owner-trusted agents have a `design` tool to work with the Design pane:

| Action | What it does |
|---|---|
| `open` | Opens the Design pane on the owner's screen, optionally focusing a `file` (or opening multiple `files`) and setting a `preset`. |
| `status` | Returns the open artboard files, currently selected element (selector, source lines, attributes, computed styles, bounding box), and all pinned notes. |
| `list` | Lists `.html` / `.htm` design files in the conversation's folder. |
| `clear_pins` | Clears pinned annotations after they have been addressed. |
| `close` | Closes the Design pane. |

When creating designs for Design mode, write clean, semantic HTML and put theme colors/spacing in `:root` CSS custom properties so the **Tokens** tab can edit them directly.

## Security

Artboards render inside an opaque-origin `<iframe sandbox="allow-scripts">` served from `design.html` with a strict `DESIGN_CSP`:

- No `allow-same-origin`, no `allow-forms`, no `allow-popups`, no network access (`connect-src 'none'`, `frame-src 'none'`, `object-src 'none'`, `worker-src 'none'`), and no remote scripts (`script-src 'self' blob: 'unsafe-eval'`).
- Inline `<script>` blocks and local `.js`/`.mjs` files inside the conversation folder run safely inside the opaque-origin offline sandbox via `blob:` URLs; external remote CDN scripts are blocked and surfaced with a one-click prompt to inline them.
- All host↔artboard messages flow over a private `MessageChannel` port transferred once on boot before any design script executes, so untrusted design JavaScript can never spoof host messages or trigger file writes.
- Local stylesheets, scripts, images, and fonts are resolved strictly within the conversation folder (blocking path traversal and symlinks outside the folder) and mounted via local `blob:` URLs.
- All file writes go through the daemon's sandboxed file write endpoint (`POST /agents/:id/view/file`), and the `design` tool is only exposed in owner-trusted conversations.
