/**
 * When may a title edit auto-generate a new local URL handle (#21)?
 *
 * Only for products that are not on Shopify yet. Once a product is live,
 * updates never send the handle to Shopify (renaming a live URL breaks links
 * and search results), so a silent local rename only made the local handle
 * drift from the live one. A deliberate handle change on a live product still
 * goes through the Product URLs page ("sync handle to Shopify").
 */
export function shouldAutoRenameHandle(args: {
  newTitle?: string | null;
  currentTitle?: string | null;
  explicitHandle?: unknown;
  shopifyProductId?: string | null;
}): boolean {
  if (!args.newTitle || args.newTitle === args.currentTitle) return false;
  if (args.explicitHandle) return false;
  if (args.shopifyProductId) return false;
  return true;
}
