/**
 * Bullet Point Generator Service
 *
 * Uses Google Gemini API to generate SEO-optimized bullet points (Sales Points)
 * for product listings. These map to Shopify metafields: custom.custom_sales_point_1
 * through custom.custom_sales_point_5
 */

import { GoogleGenerativeAI } from "@google/generative-ai";
import { checkSalesPoint, fillerProblems, SALES_POINT_MAX_CHARS } from "@shared/sales-point-rules";
import { findNewFacts } from "@shared/sales-point-rewrite";
import { geminiModel } from "./ai/gemini-model.js";

// ============================================================================
// Types
// ============================================================================

export interface BulletPointGenerationRequest {
  /** Product title */
  title: string;
  /** Product description (HTML allowed) */
  description?: string;
  /** SEO focus keyword */
  focusKeyword?: string;
  /** Product type (e.g., "T-Shirt", "Jacket") */
  productType?: string;
  /** Brand name */
  vendor?: string;
  /** Product tags */
  tags?: string[];
  /** Existing bullet points to improve/replace */
  existingBulletPoints?: string[];
  /** Number of bullet points to generate (default 5, max 5) */
  count?: number;
}

export interface BulletPointGenerationResult {
  success: boolean;
  bulletPoints?: string[];
  error?: string;
  tokensUsed?: number;
  /** Set when fewer bullets than requested passed the rules (#22) */
  warning?: string;
}

/** Sends a prompt to a model and returns its text. Gemini by default. */
export type CompleteFn = (prompt: string) => Promise<string>;

/** Model attempts per request: the first one plus regenerations (#22). */
export const MAX_ATTEMPTS = 3;

// ============================================================================
// Main Generation Function
// ============================================================================

/**
 * Generate SEO-optimized bullet points for a product
 */
export async function generateBulletPoints(
  request: BulletPointGenerationRequest,
  completeFn?: CompleteFn
): Promise<BulletPointGenerationResult> {
  try {
    console.log(`[Bullet Points] Generating bullet points for: ${request.title}`);

    // Validate required fields
    if (!request.title || request.title.trim().length === 0) {
      return {
        success: false,
        error: "Product title is required",
      };
    }

    const complete = completeFn ?? geminiComplete();
    if (!complete) {
      console.error("[Bullet Points] GEMINI_API_KEY not found in environment");
      return {
        success: false,
        error:
          "AI service not configured. Please set GEMINI_API_KEY environment variable.",
      };
    }

    return await generateWithRules(request, complete);
  } catch (error: any) {
    console.error("[Bullet Points] Error during generation:", error);
    return {
      success: false,
      error: `AI generation failed: ${error.message}`,
    };
  }
}


// ============================================================================
// Generation with rule checks (#22)
// ============================================================================

function geminiComplete(): CompleteFn | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  const genAI = new GoogleGenerativeAI(apiKey);
  const model = genAI.getGenerativeModel({ model: geminiModel() });
  return async (prompt: string) => {
    const result = await model.generateContent(prompt);
    return result.response.text();
  };
}

/**
 * Ask the model, keep the bullets that pass the sales-point rules, and ask
 * again for the missing ones (telling the model what was wrong), up to
 * MAX_ATTEMPTS calls. Bullets are never cut to fit: a cut highlight reads
 * as broken text on Google and Amazon.
 */
export async function generateWithRules(
  request: BulletPointGenerationRequest,
  complete: CompleteFn
): Promise<BulletPointGenerationResult> {
  const count = Math.min(Math.max(request.count || 5, 1), 5);
  const allowedCaps = request.vendor ? [request.vendor] : [];
  // Everything the product record says: a bullet may only state these facts
  // (numbers, names, materials, features). The focus keyword is the editor's
  // own input and must be usable in bullet 1.
  const factSources = [
    request.title, request.description ? stripHtml(request.description) : "", request.vendor ?? "",
    request.productType ?? "", ...(request.tags ?? []), request.focusKeyword ?? "",
  ];
  const accepted: string[] = [];
  let rejected: Array<{ text: string; problems: string[] }> = [];
  let attempts = 0;

  while (accepted.length < count && attempts < MAX_ATTEMPTS) {
    attempts++;
    const need = count - accepted.length;
    const prompt = buildPrompt(request, need, accepted, rejected);
    console.log(`[Bullet Points] Attempt ${attempts}: asking for ${need} bullet point(s)`);
    const text = await complete(prompt);
    // Look at every candidate the model returned, not just the first `need`:
    // a rejected one should not hide a good one behind it
    const parsed = parseResponse(text, 10) || [];

    rejected = [];
    for (const raw of parsed) {
      const bullet = cleanBullet(raw);
      if (!bullet) continue;
      const problems = [
        ...checkSalesPoint(bullet, allowedCaps).problems,
        ...fillerProblems(bullet, request.vendor),
        ...findNewFacts(bullet, factSources, allowedCaps).map((f) => `adds "${f.match}", which the product information does not say`),
      ];
      if (problems.length === 0 && !accepted.includes(bullet)) {
        accepted.push(bullet);
        if (accepted.length === count) break;
      } else if (problems.length > 0) {
        rejected.push({ text: bullet, problems });
      }
    }
    if (rejected.length > 0) {
      console.log(`[Bullet Points] Attempt ${attempts}: ${rejected.length} rejected:`, rejected.map((r) => r.problems.join("; ")));
    }
  }

  if (accepted.length === 0) {
    return {
      success: false,
      error: "The AI could not write bullet points that meet the sales-point rules (max 150 characters, Title Case header, no promotional words). Please try again.",
    };
  }

  console.log(`[Bullet Points] Generated ${accepted.length} of ${count} bullet points in ${attempts} attempt(s)`);
  return {
    success: true,
    bulletPoints: accepted,
    ...(accepted.length < count
      ? { warning: `Only ${accepted.length} of ${count} bullet points met the rules. Generate again or write the rest by hand.` }
      : {}),
  };
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Build the generation prompt. The rules are the approved sales-point rules
 * (#22, shared/sales-point-rules.ts): they serve Amazon bullets and Google
 * product highlights at once, so Google's stricter limits apply.
 */
export function buildPrompt(
  request: BulletPointGenerationRequest,
  count: number,
  alreadyAccepted: readonly string[] = [],
  rejected: ReadonlyArray<{ text: string; problems: string[] }> = []
): string {
  // Clean HTML from description
  const cleanDescription = request.description
    ? stripHtml(request.description)
    : "";

  // Determine the focus keyword
  const focusKeyword = request.focusKeyword || request.title;
  const firstMustHaveKeyword = alreadyAccepted.length === 0;

  const keep = alreadyAccepted.length
    ? `\nALREADY WRITTEN (do not repeat these benefits):\n${alreadyAccepted.map((b) => `- ${b}`).join("\n")}\n`
    : "";
  const fix = rejected.length
    ? `\nYOUR PREVIOUS ATTEMPT BROKE THE RULES. Rejected:\n${rejected.map((r) => `- "${r.text}" -> ${r.problems.join("; ")}`).join("\n")}\nWrite new ones that follow every rule.\n`
    : "";

  return `You are an e-commerce copywriter for clothing and apparel. You write product bullet points that are used as Amazon bullet points AND Google Shopping product highlights.

Write ${count} bullet point(s) for this product.

PRODUCT INFORMATION:
- Title: ${request.title}
- Brand: ${request.vendor || "Not specified"}
- Category: ${request.productType || "General"}
- Tags: ${request.tags?.slice(0, 10).join(", ") || "None"}
- Description: ${cleanDescription || "None"}

TARGET KEYWORD: "${focusKeyword}"
${keep}${fix}
HARD RULES (a bullet that breaks any rule is rejected):
1. MAXIMUM ${SALES_POINT_MAX_CHARS} characters per bullet, counting spaces. Aim for 100-140.
2. Start with a 2-3 word header in Title Case, then a colon and a space, then the benefit. Example: "Comfortable Fit: ..."
3. Never write words in ALL CAPS. Only real abbreviations (USA, XL, NFL) and brand names or model codes written that way in the title (e.g. 9FIFTY, SYIP) may be capitals.
4. No promotional words: premium, guaranteed, exclusive, best, perfect. No price, sale, shipping, returns, refund or guarantee claims.
5. No fabric percentages (e.g. "60% cotton", "100 percent cotton") and no care instructions (washing, drying, ironing).
6. Do not repeat the full product title inside the bullet. Use the space for the benefit.
7. Only state facts in the product information above. Every number, name, material, fabric, fit and feature must appear there; do not invent materials, features, care or policies. If the information supports fewer than ${count} different bullets, return fewer. Never pad.
8. No emojis, special symbols or HTML. Write each bullet as a phrase with NO period or other punctuation at the end (Amazon style).
9. Every bullet says something about THIS product. No header that is only the brand name, and no filler such as "Authentic [brand] streetwear" or "Part of the [brand] lineup".
${firstMustHaveKeyword ? `10. The FIRST bullet must include "${focusKeyword}" naturally, or its most important words if the full keyword does not fit.\n` : ""}11. Each bullet covers a different customer benefit.

CORRECT EXAMPLES (style only: their facts are NOT this product's facts):
Comfortable Fit: Relaxed through the hip with stretch fabric that moves with you all day
Clean Finish: Tonal stitching and a flat-felled inseam keep the look sharp after many wears
Easy Styling: Pairs with sneakers or boots for a casual look that works from day to night

WRONG (rejected):
"PREMIUM QUALITY - Crafted from ..."  (ALL CAPS header, promotional word, dash instead of colon)
"Easy Care: Machine wash cold, tumble dry low."  (care instructions)
"Peace Of Mind: Satisfaction guaranteed with easy returns."  (guarantee and returns claim)

OUTPUT FORMAT:
Return ONLY a JSON array of ${count} string(s). No markdown, no explanation.
["Header Words: Benefit phrase with no ending punctuation"]

Write ${count} bullet point(s) now:`;
}

/**
 * Parse the AI response to extract bullet points
 */
export function parseResponse(text: string, expectedCount: number): string[] | null {
  try {
    // Clean the response
    let cleanText = text.trim();

    // Remove markdown code blocks if present
    if (cleanText.startsWith("```json")) {
      cleanText = cleanText.slice(7);
    } else if (cleanText.startsWith("```")) {
      cleanText = cleanText.slice(3);
    }
    if (cleanText.endsWith("```")) {
      cleanText = cleanText.slice(0, -3);
    }

    cleanText = cleanText.trim();

    // Try to parse as JSON array
    const parsed = JSON.parse(cleanText);

    if (Array.isArray(parsed)) {
      return parsed
        .filter((item) => typeof item === "string" && item.trim().length > 0)
        .slice(0, expectedCount);
    }

    // If parsed is an object with a bulletPoints or similar property
    if (parsed.bulletPoints && Array.isArray(parsed.bulletPoints)) {
      return parsed.bulletPoints
        .filter((item: any) => typeof item === "string" && item.trim().length > 0)
        .slice(0, expectedCount);
    }

    return null;
  } catch (error) {
    console.error("[Bullet Points] Failed to parse response:", error);

    // Try to extract bullet points from plain text
    const lines = text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
      .filter((line) => !line.startsWith("```"))
      .filter((line) => !line.startsWith("[") && !line.startsWith("]"))
      .map((line) => {
        // Remove leading numbers, dashes, bullets
        return line.replace(/^[\d\-\*\•\.]+\s*/, "").trim();
      })
      .filter((line) => line.length > 10);

    if (lines.length >= 1) {
      return lines.slice(0, expectedCount);
    }

    return null;
  }
}

/**
 * Tidy one bullet from the model: trim, unwrap quotes, collapse whitespace,
 * drop a trailing period.
 * Never shortens it (#22): length is checked by the rules, and a bullet that is
 * too long is regenerated instead of cut mid-sentence.
 */
export function cleanBullet(text: string): string {
  // Straight marks only (the load normalised ’ ‘ “ ” and the en dash; feeds
  // and Amazon show curly marks inconsistently). First, so curly wrapping
  // quotes are unwrapped too.
  let cleaned = text.trim().replace(/[‘’‛]/g, "'").replace(/[“”‟]/g, '"').replace(/–/g, "-");
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1);
  }
  // Amazon style: no ending punctuation. Drop a single trailing period the
  // model may still add (not "..." and not a period inside the text).
  return cleaned.replace(/\s+/g, " ").trim().replace(/(?<!\.)\.$/, "");
}

/**
 * Strip HTML tags from text
 */
function stripHtml(html: string): string {
  return html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}
