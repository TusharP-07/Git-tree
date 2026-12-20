/** Keep an anchored, viewport-level popover visible even at screen edges. */
export function getPopoverPosition(
  anchor: { left: number; top: number; bottom: number },
  viewportWidth: number,
  viewportHeight: number,
) {
  const margin = 12;
  const gap = 8;
  const width = Math.min(400, Math.max(0, viewportWidth - margin * 2));
  const left = Math.max(margin, Math.min(anchor.left, viewportWidth - width - margin));
  const below = Math.max(0, viewportHeight - anchor.bottom - gap - margin);
  const above = Math.max(0, anchor.top - gap - margin);
  if (below < 240 && above > below) {
    return { left, width, bottom: viewportHeight - anchor.top + gap, maxHeight: above };
  }
  return { left, width, top: anchor.bottom + gap, maxHeight: below };
}
