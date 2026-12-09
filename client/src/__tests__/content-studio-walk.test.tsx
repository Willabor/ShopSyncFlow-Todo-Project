/**
 * Content Studio walkthrough fixes (THRDS Boys Stacked Ripped Jeans, 2026-12-09):
 * A2 source label, A3 saved chart shown on open, A4 upload confidence,
 * C8 no automatic Focus Keyword overwrite, C9 missing Trends data is "no data", not 0%.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  SizeChartDisplay,
  pickSavedSizeChart,
  sizeChartSourceLabel,
  uploadConfidencePercent,
} from "@/components/size-chart-display";
import {
  KeywordResearchPanel,
  variationValueLabel,
  keywordDataWarnings,
} from "@/components/keyword-research-panel";

vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: vi.fn() }) }));

// The Thrds upload as stored in brand_size_charts (81cf7174…), trimmed.
const thrdsUpload = {
  id: "81cf7174",
  vendorId: "thrds",
  category: "Jeans",
  version: 1,
  isActive: true,
  uploadMethod: "manual_upload",
  originalFileName: "boys-stack-fit-spec.png",
  createdAt: "2026-12-09T15:51:01.677Z",
  sourceUrl: null,
  imageUrl: null,
  fitGuidance: "Measurements are flat garment measurements.",
  sizeChartData: { parsedTables: { Jeans: '<table class="size-chart-table"><tr><td>S (8)</td></tr></table>' } },
};

describe("A3 pickSavedSizeChart", () => {
  it("finds the active chart for the category, case-insensitive", () => {
    expect(pickSavedSizeChart([thrdsUpload], "jeans")?.id).toBe("81cf7174");
  });
  it("ignores inactive charts and other categories", () => {
    expect(pickSavedSizeChart([{ ...thrdsUpload, isActive: false }], "Jeans")).toBeNull();
    expect(pickSavedSizeChart([thrdsUpload], "Tops")).toBeNull();
    expect(pickSavedSizeChart([{ ...thrdsUpload, category: "Jeans (off 2026-12-09)" }], "Jeans")).toBeNull();
  });
  it("takes the newest version", () => {
    const v2 = { ...thrdsUpload, id: "v2", version: 2 };
    expect(pickSavedSizeChart([thrdsUpload, v2], "Jeans")?.id).toBe("v2");
  });
  it("handles no data", () => {
    expect(pickSavedSizeChart(null, "Jeans")).toBeNull();
    expect(pickSavedSizeChart([thrdsUpload], undefined)).toBeNull();
  });
});

describe("A2 sizeChartSourceLabel", () => {
  it("a manual upload is never 'From <vendor> website' / 'Cached'", () => {
    const l = sizeChartSourceLabel(thrdsUpload, "Thrds");
    expect(l.badge).toBe("Uploaded");
    expect(l.description).toContain("Uploaded by hand: boys-stack-fit-spec.png");
    expect(l.description).not.toContain("website");
  });
  it("a scraped chart says where it came from", () => {
    expect(sizeChartSourceLabel({ uploadMethod: "auto_scrape" }, "EPTM")).toEqual({
      description: "From EPTM website",
      badge: "Saved",
    });
  });
  it("image-based stays image-based", () => {
    expect(sizeChartSourceLabel({ sizeChartType: "image" }, "X").badge).toBe("Image-Based");
  });
});

describe("A4 uploadConfidencePercent", () => {
  it("reads sizeChart.confidence as the server sends it (0.98 -> 98)", () => {
    expect(uploadConfidencePercent({ confidence: 0.98 })).toBe(98);
  });
  it("still reads the old aiAnalysisResult shape", () => {
    expect(uploadConfidencePercent({ aiAnalysisResult: { confidence: 0.5 } })).toBe(50);
  });
  it("0 when nothing is there, never NaN", () => {
    expect(uploadConfidencePercent({})).toBe(0);
    expect(uploadConfidencePercent({ confidence: "x" })).toBe(0);
  });
});

describe("A3 SizeChartDisplay shows the saved chart when it opens", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("loads the stored upload without any click", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url === "/api/vendors/thrds/size-charts") {
        return new Response(JSON.stringify([thrdsUpload]), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(<SizeChartDisplay vendorId="thrds" vendorName="Thrds" category="Jeans" productName="THRDS Boys Stacked Ripped Jeans" />);

    expect(await screen.findByText(/Uploaded by hand: boys-stack-fit-spec.png/)).toBeInTheDocument();
    expect(screen.getByText("Uploaded")).toBeInTheDocument();
    expect(screen.queryByText(/From Thrds website/)).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1); // only the read; no scrape started
  });

  it("shows the fetch button when nothing is stored", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("[]", { status: 200 })));
    render(<SizeChartDisplay vendorId="thrds" vendorName="Thrds" category="Jeans" />);
    expect(await screen.findByText(/Get Size Chart \(Auto-Scrape\)/)).toBeInTheDocument();
  });
});

describe("C9 variationValueLabel / keywordDataWarnings", () => {
  it("no data is shown as unknown, never as 0%", () => {
    expect(variationValueLabel({ relativeInterest: 0, noData: true })).toBe("No data (unknown, not 0)");
    expect(variationValueLabel({ relativeInterest: 40 })).toBe("Search Interest: 40%");
    expect(variationValueLabel({ relativeInterest: 100, monthlySearches: 12100 })).toBe("12,100 searches/month");
  });
  it("collects each warning once", () => {
    expect(keywordDataWarnings({ warning: "a" }, { warning: "a" })).toEqual(["a"]);
    expect(keywordDataWarnings(null, {})).toEqual([]);
  });
});

describe("C8 + C9 KeywordResearchPanel", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const warning = "Google Trends did not answer (Google blocks this unofficial tool). Search interest is unknown, not 0%.";

  beforeEach(() => {
    fetchMock = vi.fn(async (url: string) => {
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
      if (url === "/api/keywords/suggest") {
        return json({ focusKeyword: "thrds jeans", confidence: "low", reasoning: "fallback", warning });
      }
      if (url === "/api/keywords/compare") {
        return json({
          original: "x",
          variations: [{ keyword: "thrds jeans", relativeInterest: 0, isHighest: false, noData: true }],
          recommended: "thrds jeans",
          recommendedScore: 0,
          trendsUnavailable: true,
          warning,
        });
      }
      return json(null);
    });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  function renderPanel(onSelectKeyword: (k: string) => void) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <KeywordResearchPanel productName="THRDS Boys Stacked Ripped Jeans (Black)" brand="Thrds" category="Jeans" onSelectKeyword={onSelectKeyword} />
      </QueryClientProvider>,
    );
  }

  it("a result never overwrites the Focus Keyword by itself; 'Use This' does", async () => {
    const onSelect = vi.fn();
    renderPanel(onSelect);
    fireEvent.click(screen.getByText("Run Full Analysis"));
    const useThis = await screen.findByText("Use This");
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.click(useThis);
    expect(onSelect).toHaveBeenCalledWith("thrds jeans");
  });

  it("shows the Trends warning and 'no data' instead of 0%", async () => {
    renderPanel(vi.fn());
    fireEvent.click(screen.getByText("Run Full Analysis"));
    await waitFor(() => expect(screen.getAllByRole("alert").length).toBe(1));
    expect(screen.getByRole("alert")).toHaveTextContent("unknown, not 0%");
    expect(await screen.findByText("No data (unknown, not 0)")).toBeInTheDocument();
    expect(screen.queryByText(/Search Interest: 0%/)).not.toBeInTheDocument();
  });

  it("R2: an empty suggestion shows 'No reliable keyword found' and no 'Use This'", async () => {
    const { NO_SUGGESTION_TEXT } = await import("@/components/keyword-research-panel");
    const reason = "No tested keyword names the product type; nothing reliable to suggest.";
    fetchMock.mockImplementation(async (url: string) => {
      const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
      if (url === "/api/keywords/suggest") return json({ focusKeyword: "", confidence: "low", reasoning: reason });
      if (url === "/api/keywords/compare") {
        return json({ original: "x", variations: [], recommended: "", recommendedScore: null, reason });
      }
      return json(null);
    });
    const onSelect = vi.fn();
    renderPanel(onSelect);
    fireEvent.click(screen.getByText("Run Full Analysis"));
    expect(await screen.findByText(NO_SUGGESTION_TEXT)).toBeInTheDocument();
    expect(screen.getByTestId("no-keyword-suggestion")).toHaveTextContent(reason);
    expect(screen.queryByText("Use This")).not.toBeInTheDocument();
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe("C6 excluded keywords are explained", () => {
  it("labels each reason; usable keywords get no label", async () => {
    const { excludedLabel } = await import("@/components/keyword-research-panel");
    expect(excludedLabel({ excluded: "bare-brand" })).toBe("Not used: brand name only");
    expect(excludedLabel({ excluded: "merged-variant", mergedWith: "threads" })).toBe('Not used: Google counts it as "threads"');
    expect(excludedLabel({ excluded: "other-division" })).toBe("Not used: other division");
    expect(excludedLabel({})).toBeNull();
  });
  it("Ads 'no data' (monthlySearches null) is shown as unknown", () => {
    expect(variationValueLabel({ relativeInterest: 0, monthlySearches: null, noData: true })).toBe("No data (unknown, not 0)");
  });
});
