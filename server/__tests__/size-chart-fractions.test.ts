import { describe, it, expect } from "vitest";
import { normalizeMeasurementValue, suspiciousMeasurementValue } from "../services/size-chart-ai-analyzer.service";

describe("#15 size-chart values keep their real fractions", () => {
  it("never turns ⅝ or ⅜ into ½", () => {
    expect(normalizeMeasurementValue("15⅝")).toBe("15⅝");
    expect(normalizeMeasurementValue("27⅜")).toBe("27⅜");
    expect(normalizeMeasurementValue("17⅛")).toBe("17⅛");
    expect(normalizeMeasurementValue("20¼")).toBe("20¼");
    expect(normalizeMeasurementValue("18¾")).toBe("18¾");
    expect(normalizeMeasurementValue("44½")).toBe("44½");
  });

  it("writes only an exact whole-and-a-half decimal as ½", () => {
    expect(normalizeMeasurementValue("32.5")).toBe("32½");
    expect(normalizeMeasurementValue("32.50")).toBe("32½");
    expect(normalizeMeasurementValue("12.55")).toBe("12.55");
    expect(normalizeMeasurementValue("0.25")).toBe("0.25");
    expect(normalizeMeasurementValue("30-32.5")).toBe("30-32.5");
    expect(normalizeMeasurementValue(" 34 ")).toBe("34");
    expect(normalizeMeasurementValue(34)).toBe("34");
  });

  it("keeps a '%' as read and flags it for a person to check", () => {
    expect(normalizeMeasurementValue("44%")).toBe("44%");
    expect(suspiciousMeasurementValue("44%")).toBe(true);
    expect(suspiciousMeasurementValue("44½")).toBe(false);
  });
});
