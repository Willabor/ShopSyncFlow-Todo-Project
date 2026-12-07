/**
 * Which Shopify status a publish request should ask for.
 *
 * - First publish of a product: always draft (house rule: draft first, QA, then active).
 * - Update / retry of a product that is already on Shopify: keep its current
 *   status. Sending `false` here turned live (active) products back into
 *   drafts on Shopify (#2).
 */
export function publishAsActiveFor(product: {
  status?: string | null;
  publishStatus?: string | null;
}): boolean {
  if (!product.publishStatus || product.publishStatus === "not_published") return false;
  return product.status === "active";
}
