/**
 * Which Meta Description to keep after a generate run (ChatDev F3, Speedy's
 * ruling 2026-12-09): an AUTO run (after picking another title) never replaces
 * a value the user edited and saved by hand, and NO run ever replaces a value
 * with '' (the server returns '' when no generated description passed the rules).
 */
export function nextMetaDescription(p: {
  current: string;
  generated: string | null | undefined;
  auto: boolean;
  editedByHand: boolean;
}): { value: string; replaced: boolean; warning?: string } {
  const current = p.current ?? "";
  const generated = (p.generated ?? "").trim();
  if (!generated) {
    return {
      value: current,
      replaced: false,
      warning: current
        ? "No new meta description passed the rules; your current one was kept."
        : "No meta description passed the rules. Write one by hand.",
    };
  }
  if (p.auto && p.editedByHand && current.trim()) {
    return { value: current, replaced: false, warning: "Your edited meta description was kept. Click Generate to replace it." };
  }
  return { value: generated, replaced: true };
}
