import { describe, it, expect } from "vitest";
import { buildMaterialSection, sizeFitInstruction } from "../services/gemini-content.service";

describe("#14 description prompt states only held facts", () => {
  it("leaves out fabric and care when no source holds them", () => {
    const out = buildMaterialSection({});
    expect(out).toBe("");
    expect(out).not.toMatch(/polyester|machine wash/i);
  });

  it("uses the held fabric and care, enriched data first", () => {
    const out = buildMaterialSection({
      enrichedData: { materialComposition: "98% Cotton 2% Spandex", careInstructions: "Wash inside out" },
      material: "Denim",
      careInstructions: "Dry clean",
    });
    expect(out).toContain("<h2>Material</h2>");
    expect(out).toContain('Use: "98% Cotton 2% Spandex"');
    expect(out).toContain('Use: "Wash inside out"');
    expect(out).not.toContain("Denim");
    expect(out).not.toMatch(/polyester|machine wash/i);
  });

  it("keeps style, color and fit lines under Product Details when no fabric/care is held", () => {
    const out = buildMaterialSection({ styleNumber: "JC-123", color: "Black" });
    expect(out).toContain("<h2>Product Details</h2>");
    expect(out).toContain("<strong>Style Number:</strong> JC-123");
    expect(out).not.toMatch(/Fabric|Care Instructions/);
  });

  it("never calls a product without a size chart an accessory", () => {
    const out = sizeFitInstruction(null);
    expect(out).not.toMatch(/This is an Accessories product/);
    expect(out).toMatch(/No size chart is available/);
  });

  it("does not suggest a fit claim when no guidance is held", () => {
    expect(sizeFitInstruction({ sizesAvailable: ["S", "M"] })).toMatch(/do not say "true to size"/);
    expect(sizeFitInstruction({ fitGuidance: "Runs small" })).toContain('Use this sizing guidance: "Runs small"');
  });
});
