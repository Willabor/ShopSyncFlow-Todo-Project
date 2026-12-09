/**
 * Length scale (Speedy, 16:47Z meta report): the old scale gave green only at
 * 55-60 and orange at 51 (Willabor's correct title), so it rewarded padding.
 * Now: red when empty or over max, orange under min, green from min to max.
 */
import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { CharacterCounter } from "@/components/ui/character-counter";

function icon(current: number, min: number, max: number) {
  const { unmount } = render(<CharacterCounter current={current} min={min} max={max} label="T" />);
  const label = screen.getByRole("img").textContent;
  unmount();
  return label;
}

describe("CharacterCounter", () => {
  it("titles: green from 30 to 60, Willabor's 51-char title included", () => {
    expect(icon(51, 30, 60)).toBe("🟢");
    expect(icon(30, 30, 60)).toBe("🟢");
    expect(icon(60, 30, 60)).toBe("🟢");
  });
  it("over max is red, under min orange, empty red", () => {
    expect(icon(61, 30, 60)).toBe("🔴");
    expect(icon(25, 30, 60)).toBe("🟠");
    expect(icon(0, 30, 60)).toBe("🔴");
  });
  it("meta description uses its own min (a 100-char description was green before)", () => {
    expect(icon(100, 120, 156)).toBe("🟠");
    expect(icon(140, 120, 156)).toBe("🟢");
  });
});
