import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import type * as React from "react";
import { MessageScroller, MessageScrollerContent, MessageScrollerViewport } from "@/components/ui/message-scroller";
import { ScrollBar } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

/**
 * Pairs stock `MessageScroller` with Base UI's `ScrollArea` so its viewport hides the native
 * scrollbar and renders the same auto-hiding `ScrollBar` used across the rest of the app.
 *
 * Chromium on macOS has a Blink coordinate-space bug where `PaintLayerScrollableArea::LastKnownMousePosition`
 * returns root-frame coordinates while `Scrollbar::LastKnownMousePositionInFrameRect` tests them against
 * the scrollbar's element-local rect. In any pane offset from the window's left edge (like a conversation
 * beside the sidebar), scrolling while the pointer rests in that phantom band expands the native overlay
 * scrollbar with a permanent track that never fades until the pointer crosses the real scrollbar edge.
 */
export function MessageScrollArea({ children, ...props }: React.ComponentProps<typeof MessageScroller>) {
	return (
		<ScrollAreaPrimitive.Root render={<MessageScroller {...props} />}>
			{children}
			<ScrollBar />
		</ScrollAreaPrimitive.Root>
	);
}

/**
 * The scrollable viewport of `MessageScrollArea`: renders stock `MessageScrollerViewport` as Base UI's
 * scroll viewport (disabling the native scrollbar and syncing the custom `ScrollBar` thumb) while
 * keeping vertical-only overflow so horizontal content never scrolls the transcript sideways.
 */
export function MessageScrollViewport({ children, style, ...props }: React.ComponentProps<typeof MessageScrollerViewport>) {
	return (
		<ScrollAreaPrimitive.Viewport
			style={{ overflow: undefined, overflowX: "hidden", overflowY: "auto", ...style }}
			render={<MessageScrollerViewport {...props} />}
		>
			{children}
		</ScrollAreaPrimitive.Viewport>
	);
}

/**
 * The content container of `MessageScrollArea`: observes content box resizes via Base UI's
 * `ScrollAreaPrimitive.Content` so the `ScrollBar` thumb tracks streaming/collapsing messages, while
 * keeping `MessageScrollerContent`'s `role="log"`, `data-slot="message-scroller-content"`, and `min-w-0`.
 */
export function MessageScrollContent({ children, className, role = "log", style, ...props }: React.ComponentProps<typeof MessageScrollerContent>) {
	return (
		<ScrollAreaPrimitive.Content
			role={role}
			className={cn("min-w-0", className)}
			style={{ minWidth: undefined, ...style }}
			render={<MessageScrollerContent {...props} />}
		>
			{children}
		</ScrollAreaPrimitive.Content>
	);
}
