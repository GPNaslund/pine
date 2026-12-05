// Right-click menu for images shown in conversations and side panels ("Copy Image").
import type React from "react";
import { contextMenu } from "@/components/page-menu";
import { api } from "./api.ts";
import { bridge, MEDIA_BASE } from "./bridge.ts";
import { copyImagePng } from "./image-copy.ts";
import { store } from "./model.ts";

export async function imageMenu(src: string, element?: HTMLImageElement): Promise<void> {
	const picked = await contextMenu([{ id: "copy", label: "Copy Image" }]);
	if (picked !== "copy") return;
	try {
		await copyImagePng(src, {
			mediaBase: MEDIA_BASE,
			fetchMedia: api.mediaBytes,
			element,
			copyViaBridge: bridge.copyImage,
		});
		store.flash("Copied the image.");
	} catch {
		store.flash("Could not copy the image.", "warn");
	}
}

export const onImageContextMenu = (src: string) => (e: React.MouseEvent<HTMLImageElement>) => {
	e.preventDefault();
	e.stopPropagation();
	void imageMenu(src, e.currentTarget);
};
