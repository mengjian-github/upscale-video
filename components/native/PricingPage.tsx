import type { Route, SiteConfig } from "@/lib/content";
import { formatCheckedDate } from "@/lib/content";
import type { PageContent } from "@/lib/content";
import { Faq, Section, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import PageActions, { checkoutHref, checkoutOffer } from "@/components/site/PageActions";
import BillingPlans from "./BillingPlans";
import { uiStringsFor } from "@/lib/ui-strings";

type Props = { route: Route; content: PageContent; config: SiteConfig };

type PlanItem = { title: string; body: string };

// One paid call to action: it goes straight to that tier's own checkout and
// marks itself for the selling funnel with the contract's offer id.
function CheckoutLink({
  product,
  label,
  primary,
  offer,
}: {
  product: string;
  label: string;
  primary?: boolean;
  offer?: boolean;
}) {
  return (
    <a
      href={checkoutHref(product)}
      className={primary ? "ss-btn ss-primary plan-cta" : "ss-btn ss-secondary plan-cta"}
      data-shipsite-checkout=""
      data-product={product}
      data-shipsite-cta=""
      data-shipsite-moment="page"
      data-shipsite-offer={offer ? checkoutOffer(product) : checkoutOffer(product)}
    >
      {label}
    </a>
  );
}

// /pricing/ — the plans first, side by side, with the period switch above the
// recurring ones; then the comparison table, then the billing questions.
export default function PricingPage({ route, content, config }: Props) {
  const byId = new Map(content.sections.map((s) => [s.id, s]));
  const t = uiStringsFor(config.language ?? "en");
  const planItems = (byId.get("plans")?.items ?? []) as PlanItem[];
  const freeItem = planItems.find((item) => item.title === "Free");
  const packItem = planItems.find((item) => /pack|seconds/i.test(item.title) && item.title !== "Free");

  function renderPlans(section: (typeof content.sections)[number]) {
    return (
      <Section id={section.id} title={section.title} lead={inline(section.body)}>
        <BillingPlans
          monthly={t.billingMonthly}
          yearly={t.billingYearly}
          save={t.billingSave}
          periodLabel={t.billingPeriod}
        >
          {/* Free — no period, one price: $0. */}
          <article className="ss-plan plan-card">
            <h3 className="plan-name">Free</h3>
            <p className="plan-price">$0</p>
            <p className="plan-price-note">{t.planFreeNote}</p>
            <ul className="plan-features">
              <li>{t.planFreeF1}</li>
              <li>{t.planFreeF2}</li>
              <li>{t.planFreeF3}</li>
              <li>{t.planFreeF4}</li>
            </ul>
            <p className="plan-terms">{t.planFreeTerms}</p>
            <a className="ss-btn ss-secondary plan-cta" href="/">
              {t.planFreeCta}
            </a>
          </article>

          {/* Pro — the recommended tier, carrying the contract's entry offer. */}
          <article className="ss-plan plan-card" data-featured="true">
            <p className="plan-badge">{t.planProBadge}</p>
            <h3 className="plan-name">Pro</h3>
            <p className="plan-price">
              <span className="plan-strike">$15</span> $9
            </p>
            <p className="plan-price-note">{t.planProMonthNote}</p>
            <p className="plan-billing">{t.planProMonthBilling}</p>
            <ul className="plan-features">
              <li>{t.planProF1}</li>
              <li>{t.planProF2}</li>
              <li>{t.planProF3}</li>
              <li>{t.planProF4}</li>
            </ul>
            <p className="plan-terms">{t.planProMonthTerms}</p>
            <CheckoutLink product="pro" label={t.planProMonthCta} primary />
          </article>

          <article className="ss-plan plan-card">
            <h3 className="plan-name">Pro</h3>
            <p className="plan-price">$12.50</p>
            <p className="plan-price-note">{t.planProYearNote}</p>
            <p className="plan-billing">{t.planProYearBilling}</p>
            <ul className="plan-features">
              <li>{t.planProF1}</li>
              <li>{t.planProF2}</li>
              <li>{t.planProF3}</li>
              <li>{t.planProF4}</li>
            </ul>
            <p className="plan-terms">{t.planProYearTerms}</p>
            <CheckoutLink product="pro-annual" label={t.planProYearCta} />
          </article>

          {/* Studio */}
          <article className="ss-plan plan-card">
            <h3 className="plan-name">Studio</h3>
            <p className="plan-price">$40</p>
            <p className="plan-price-note">{t.planStudioMonthNote}</p>
            <p className="plan-billing">{t.planStudioMonthBilling}</p>
            <ul className="plan-features">
              <li>{t.planStudioF1}</li>
              <li>{t.planStudioF2}</li>
              <li>{t.planStudioF3}</li>
              <li>{t.planStudioF4}</li>
            </ul>
            <p className="plan-terms">{t.planStudioMonthTerms}</p>
            <CheckoutLink product="studio" label={t.planStudioMonthCta} />
          </article>

          <article className="ss-plan plan-card">
            <h3 className="plan-name">Studio</h3>
            <p className="plan-price">$33.33</p>
            <p className="plan-price-note">{t.planStudioYearNote}</p>
            <p className="plan-billing">{t.planStudioYearBilling}</p>
            <ul className="plan-features">
              <li>{t.planStudioF1}</li>
              <li>{t.planStudioF2}</li>
              <li>{t.planStudioF3}</li>
              <li>{t.planStudioF4}</li>
            </ul>
            <p className="plan-terms">{t.planStudioYearTerms}</p>
            <CheckoutLink product="studio-annual" label={t.planStudioYearCta} />
          </article>

          {/* 160 AI Seconds — a one-time pack, no period. */}
          <article className="ss-plan plan-card">
            <h3 className="plan-name">{t.planPackName}</h3>
            <p className="plan-price">$19</p>
            <p className="plan-price-note">{t.planPackNote}</p>
            <ul className="plan-features">
              <li>{t.planPackF1}</li>
              <li>{t.planPackF2}</li>
              <li>{t.planPackF3}</li>
              <li>{t.planPackF4}</li>
            </ul>
            <p className="plan-terms">{t.planPackTerms}</p>
            <CheckoutLink product="pack-160" label={t.planPackCta} />
          </article>
        </BillingPlans>
        {freeItem || packItem ? (
          <p className="pricing-note">{t.pricingNote}</p>
        ) : null}
      </Section>
    );
  }

  function renderComparison(section: (typeof content.sections)[number]) {
    const table = section.table;
    if (!table) return <Section id={section.id} title={section.title} lead={inline(section.body)} />;
    const columns = table.columns;
    return (
      <Section id={section.id} title={section.title} lead={inline(section.body)}>
        <div className="ss-scroll">
          <table className="cmp-table">
            <caption className="ss-visually-hidden">{table.caption}</caption>
            <thead>
              <tr>
                <th scope="col">{t.planFeatureCol}</th>
                {columns.map((c) => (
                  <th scope="col" key={c}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, rowIndex) => (
                <tr key={row.recordKey ?? rowIndex}>
                  {row.cells.map((cell, i) =>
                    i === 0 ? (
                      <th scope="row" key={i}>
                        {cell}
                      </th>
                    ) : (
                      <td key={i} data-label={columns[i - 1]}>
                        {cell}
                      </td>
                    )
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {table.lastCheckedAt ? (
          <p className="uv-tabledate">
            {t.lastUpdated} <time dateTime={table.lastCheckedAt}>{formatCheckedDate(table.lastCheckedAt)}</time>
          </p>
        ) : null}
      </Section>
    );
  }

  function renderSection(section: (typeof content.sections)[number]) {
    if (section.id === "plans") return renderPlans(section);
    if (section.id === "comparison") return renderComparison(section);
    if (section.id === "faq") {
      return (
        <Faq
          id={section.id}
          title={section.title}
          lead={inline(section.body)}
          items={(content.faq ?? []).map((f) => ({ q: inline(f.question), a: inline(f.answer) }))}
        />
      );
    }
    return (
      <Section id={section.id} title={section.title} lead={inline(section.body)}>
        {section.items?.length ? (
          <ul className="ss-points">
            {section.items.map((item, i) => (
              <li key={i}>{inline(String(item))}</li>
            ))}
          </ul>
        ) : null}
      </Section>
    );
  }

  return (
    <>
      <SiteHeader route={route} config={config} />
      <main id="main" className="pricing-page">
        <section className="page-head" aria-labelledby="page-title">
          <h1 id="page-title">{inline(content.h1)}</h1>
          {content.heroText ? <p className="page-lede">{inline(content.heroText)}</p> : null}
          <PageActions ctas={content.ctas} />
        </section>
        {content.sections.map((section) => (
          <div key={section.id}>{renderSection(section)}</div>
        ))}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
