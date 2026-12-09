/** Title check + one retry (Willabor #32909). Pure: the AI call is passed in. */
import { checkTitles, titleDivision, type CheckedTitle } from "../../shared/title-rules";

/**
 * Generate titles, check each one in code (shared/title-rules.ts), and retry ONCE
 * with the problems when any title fails. Passing titles come first; titles that
 * still fail are returned marked, never silently.
 */
export async function generateCheckedTitles(
  params: any,
  generate: (p: any) => Promise<string[]>,
): Promise<{ titles: string[]; titleChecks: CheckedTitle[]; retried: boolean }> {
  const ctx = {
    focusKeyword: params.targetKeyword,
    brand: params.brand,
    color: params.color,
    division: titleDivision(params),
    productName: params.productName,
  };
  let checks = checkTitles(await generate(params), ctx);
  let retried = false;
  const failing = checks.filter((c) => c.problems.length > 0);
  if (failing.length > 0) {
    retried = true;
    const feedback = Array.from(new Set(failing.flatMap((c) => c.problems)));
    try {
      const second = checkTitles(await generate({ ...params, retryFeedback: feedback }), ctx);
      const seen = new Set<string>();
      const merged = [...checks, ...second]
        .filter((c) => (seen.has(c.title.toLowerCase()) ? false : (seen.add(c.title.toLowerCase()), true)))
        .sort((a, b) => a.problems.length - b.problems.length);
      checks = merged.slice(0, 5);
    } catch (err: any) {
      console.warn(`Title retry failed, keeping first attempt: ${err?.message}`);
    }
  }
  for (const c of checks) {
    if (c.problems.length) console.log(`[TitleCheck] fail "${c.title}" rule=${c.problems.join(",")}`);
  }
  return { titles: checks.map((c) => c.title), titleChecks: checks, retried };
}
