/** Title check + one retry (Willabor #32909). Pure: the AI call is passed in. */
import { checkTitles, titleDivision, type CheckedTitle } from "../../shared/title-rules";
import { factWordProblems } from "../../shared/description-rules";
import { descriptionDataText } from "./description-check";

export const NO_KEYWORD_NOTICE = "Set a Focus Keyword first: titles are not checked for it.";

/**
 * Generate titles, check each one in code (shared/title-rules.ts), and retry ONCE
 * with the problems when any title fails. Passing titles come first; titles that
 * still fail are returned marked, never silently.
 */
export async function generateCheckedTitles(
  params: any,
  generate: (p: any) => Promise<string[]>,
): Promise<{ titles: string[]; titleChecks: CheckedTitle[]; retried: boolean; notice?: string }> {
  const ctx = {
    focusKeyword: params.targetKeyword,
    brand: params.brand,
    color: params.color,
    division: titleDivision(params),
    productName: params.productName,
  };
  // No focus keyword is a missing field, not something the AI can fix (ChatDev T1):
  // one notice above the titles, no per-title mark, no retry for it.
  const noKeyword = !String(params.targetKeyword ?? "").trim();
  const notice = noKeyword ? NO_KEYWORD_NOTICE : undefined;
  // Fact words in a title must be in our data too (ChatDev): an invented 'Denim'
  // would otherwise make every description fail, since the description must use the title.
  const dataText = descriptionDataText(params);
  const check = (titles: string[]) =>
    checkTitles(titles, ctx).map((c) => ({
      ...c,
      problems: [...c.problems.filter((p) => p !== "keyword:none-set"), ...factWordProblems(c.title, dataText)],
    }));

  let checks = check(await generate(params));
  let retried = false;
  const failing = checks.filter((c) => c.problems.length > 0);
  if (failing.length > 0) {
    retried = true;
    const feedback = Array.from(new Set(failing.flatMap((c) => c.problems)));
    try {
      const second = check(await generate({ ...params, retryFeedback: feedback }));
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
  return { titles: checks.map((c) => c.title), titleChecks: checks, retried, ...(notice ? { notice } : {}) };
}
