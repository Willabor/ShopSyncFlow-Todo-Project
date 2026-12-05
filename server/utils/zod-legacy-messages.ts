import type { z } from "zod";

/**
 * Per-parse zod error map that restores zod 3's default wording for the issues a user
 * can see in the Content Studio save toast. Custom messages set on a schema still win,
 * because zod 4 gives schema-level messages precedence over a per-parse map.
 */
export const legacyZodMessages: z.core.$ZodErrorMap = (iss) => {
  if (iss.code === "invalid_type") {
    if (iss.input === undefined) return "Required";
    const received = iss.input === null ? "null" : Array.isArray(iss.input) ? "array" : typeof iss.input;
    return `Expected ${iss.expected}, received ${received}`;
  }
  if (iss.origin === "string") {
    if (iss.code === "too_big") {
      return `String must contain ${iss.inclusive ? "at most" : "under"} ${iss.maximum} character(s)`;
    }
    if (iss.code === "too_small") {
      return `String must contain ${iss.inclusive ? "at least" : "over"} ${iss.minimum} character(s)`;
    }
  }
  return undefined;
};
