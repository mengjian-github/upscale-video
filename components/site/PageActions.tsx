import Link from "next/link";

type Cta = { label: string; href: string; primary?: boolean; action?: string; product?: string };

// The entry offer the pricing contract gives: Pro's first month at $9.
// Every paid call to action leads with it and goes straight to that plan's
// checkout; the id stays stable so the funnel can attribute the click.
const OFFER_BY_PRODUCT: Record<string, string> = {
  pro: "pro-intro",
  "pro-annual": "pro-annual",
  studio: "studio",
  "studio-annual": "studio-annual",
  "pack-160": "pack-160",
};

/** Where a paid call to action goes: that tier's own checkout, never a plan page. */
export function checkoutHref(product: string): string {
  return `/api/pay/checkout?plan=${encodeURIComponent(product)}`;
}

/** The offer id a paid control marks itself with (the contract's entry offer first). */
export function checkoutOffer(product: string): string {
  return OFFER_BY_PRODUCT[product] ?? product;
}

// A page's approved call-to-action row, rendered straight from content.<page>.ctas.
// A cta with action "checkout" goes to that tier's checkout and marks itself
// for the selling funnel; every other cta keeps its own href.
export default function PageActions({ ctas }: { ctas?: Cta[] }) {
  if (!ctas?.length) return null;
  return (
    <p className="page-actions">
      {ctas.map((cta) => {
        const checkout = cta.action === "checkout" && !!cta.product;
        const href = checkout ? checkoutHref(cta.product!) : cta.href;
        return (
          <Link
            key={cta.href + cta.label}
            href={href}
            className={cta.primary ? "ss-primary ss-btn" : "ss-btn ss-secondary"}
            {...(checkout
              ? {
                  "data-shipsite-checkout": "",
                  "data-product": cta.product,
                  "data-shipsite-cta": "",
                  "data-shipsite-moment": "page",
                  "data-shipsite-offer": checkoutOffer(cta.product!),
                }
              : {})}
          >
            {cta.label}
          </Link>
        );
      })}
    </p>
  );
}
