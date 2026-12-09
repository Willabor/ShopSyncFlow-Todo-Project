/** Description check + one retry (walkthrough 2026-12-09). Pure: the AI call is passed in. */
import { checkDescription, cleanFitGuidance, type DescriptionContext } from "../../shared/description-rules";

export const NO_KEYWORD_DESCRIPTION_NOTICE = "Set a Focus Keyword first: the description is not checked for it.";

/** All of OUR data for this product as one text: a fact word is allowed only if it appears here. */
export function descriptionDataText(params: any): string {
  const e = params.enrichedData || {};
  const b = params.brandData || {};
  return [
    params.productName,
    // NOT params.selectedTitle: the title is AI text; a fact in it is not our data (ChatDev D-R1)
    params.category,
    params.productType,
    params.googleCategory?.name,
    ...(params.keyFeatures || []),
    params.vendorDescription,
    e.materialComposition,
    e.careInstructions,
    ...(e.features || []),
    e.brandDescription,
    params.material,
    params.careInstructions,
    params.fitType,
    cleanFitGuidance(params.sizeData?.fitGuidance).fit,
    ...(params.sizeData?.sizesAvailable || []),
    b.description,
    b.specialty,
  ]
    .filter(Boolean)
    .join(" \n ");
}

export function descriptionContext(params: any): DescriptionContext {
  const e = params.enrichedData || {};
  const b = params.brandData || {};
  return {
    focusKeyword: params.targetKeyword,
    selectedTitle: params.selectedTitle,
    productName: params.productName,
    brand: params.brand,
    dataText: descriptionDataText(params),
    hasBrandData: !!(b.description || b.specialty || e.brandDescription),
  };
}

/**
 * Generate, check in code, retry ONCE with the problems. The attempt with fewer
 * problems is returned, with its problems listed - never silently.
 * No focus keyword is a missing field: one notice, no retry for it (as for titles).
 */
export async function generateCheckedDescription(
  params: any,
  generate: (p: any) => Promise<string>,
): Promise<{ description: string; descriptionProblems: string[]; retried: boolean; notice?: string }> {
  const ctx = descriptionContext(params);
  const noKeyword = !String(params.targetKeyword ?? "").trim();
  const check = (html: string) => checkDescription(html, ctx).filter((c) => c !== "keyword:none-set");

  let description = await generate(params);
  let problems = check(description);
  let retried = false;
  if (problems.length > 0) {
    retried = true;
    try {
      const second = await generate({ ...params, retryFeedback: problems });
      const secondProblems = check(second);
      if (secondProblems.length <= problems.length) {
        description = second;
        problems = secondProblems;
      }
    } catch (err: any) {
      console.warn(`Description retry failed, keeping first attempt: ${err?.message}`);
    }
  }
  if (problems.length) console.log(`[DescriptionCheck] fail rule=${problems.join(",")}`);
  return {
    description,
    descriptionProblems: problems,
    retried,
    ...(noKeyword ? { notice: NO_KEYWORD_DESCRIPTION_NOTICE } : {}),
  };
}
