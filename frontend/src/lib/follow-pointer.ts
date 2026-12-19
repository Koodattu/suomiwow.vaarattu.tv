const CURSOR_GAP = 16, VIEWPORT_MARGIN = 8;
const FOLLOW_PROPERTIES = ["position", "left", "top", "right", "bottom", "transform"] as const;

/**
 * As on Wowhead, a mouse-opened tooltip sits above and right of the cursor and moves with it, turning to the
 * left or below where the window ends. Styles are set directly, so following the mouse causes no re-render.
 */
export function followPointer(tooltip: HTMLElement | null, x: number, y: number) {
  if (!tooltip?.offsetWidth) return;
  const { offsetWidth: width, offsetHeight: height } = tooltip;
  let left = x + CURSOR_GAP, top = y - height - CURSOR_GAP;
  if (left + width > window.innerWidth - VIEWPORT_MARGIN) left = x - width - CURSOR_GAP;
  if (top < VIEWPORT_MARGIN) top = Math.min(y + CURSOR_GAP, window.innerHeight - height - VIEWPORT_MARGIN);
  Object.assign(tooltip.style, { position: "fixed", left: `${Math.max(VIEWPORT_MARGIN, left)}px`,
    top: `${Math.max(VIEWPORT_MARGIN, top)}px`, right: "auto", bottom: "auto", transform: "none" });
}

/** Back to the place the tooltip's own styles give it. */
export const stopFollowing = (tooltip: HTMLElement | null) => FOLLOW_PROPERTIES.forEach(property => tooltip?.style.removeProperty(property));
