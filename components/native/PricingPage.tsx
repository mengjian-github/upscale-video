import type { Route, SiteConfig } from "@/lib/content";
import { formatCheckedDate } from "@/lib/content";
import type { PageContent } from "@/lib/content";
import { Section, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import PageActions from "@/components/site/PageActions";

type Props = { route: Route; content: PageContent; config: SiteConfig };

type PlanItem = { title: string; body: string };

// Split "AI Pro — $5 for your first month, then $12/mo" into name and price
// line so the price reads as its own element on the card.
function splitPlan(item: PlanItem): { name: string; price: string | null } {
  const m = item.title.match(/^(.*?)\s*[—-]\s*(\$.*)$/);
  if (m) return { name: m[1], price: m[2] };
  return { name: item.title, price: null };
}

// /pricing/ — a conventional pricing page: the plans side by side first,
// then the comparison table, checkout terms, FAQ.
export default function PricingPage({ route, content, config }: Props) {
  const byId = new Map(content.sections.map((s) => [s.id, s]));
  const overview = byId.get("overview");
  const plans = byId.get("plans");
  const comparison = byId.get("comparison");
  const checkout = byId.get("checkout");
  const planItems = (plans?.items ?? []) as PlanItem[];
  // Free-first launch: paid tiers are announced, not sold. The Plans lead
  // states once that paid plans are coming soon and the prices are planned
  // launch prices; no card carries a checkout control. The free tier's live
  // badge clears itself when the platform removes freeFirstLaunch from the
  // site config.
  const paidComingSoon = "freeFirstLaunch" in config;
  // The source also lists a one-time pack without any comparison cells.
  // Include only populated columns and prefer explicit current plan limits
  // where a stale comparison conflicts with the listed plan.
  const table = comparison?.table;
  const columns = table?.columns.filter((_, i) => table.rows.some(row => row.cells[i+1] != null)) ?? [];

  // The card rows that hold the four subscription tiers; each row is a size
  // the visitor selects (data-shipsite-plan-option) inside the column whose
  // one checkout link buys the selected row.
  const subRows: { id: string; name: string; price: string; terms: string; billing?: "month" | "year" }[] = [
    { id: "pro", name: "Pro", price: "$15", terms: "$9 for your first month for new customers, then $15/mo. 160 AI seconds a month.", billing: "month" },
    { id: "pro-annual", name: "Pro yearly", price: "$150", terms: "a year, $12.50/mo equivalent, save 17%. The same 160 AI seconds a month.", billing: "year" },
    { id: "studio", name: "Studio", price: "$40", terms: "a month. 440 AI seconds a month.", billing: "month" },
    { id: "studio-annual", name: "Studio yearly", price: "$400", terms: "a year, $33.33/mo equivalent, save 17%. The same 440 AI seconds a month.", billing: "year" },
  ];
  const packRow = {
    id: "pack-160",
    name: "160 AI Seconds",
    price: "$19",
    terms: "once, 160 cloud seconds that never expire, about $0.119 per second. No subscription to manage.",
  };

  return (
    <>
      <SiteHeader config={config} />
      <main id="main" className="pricing-page">
        <section className="page-head" aria-labelledby="page-title">
          <h1 id="page-title">{inline(content.h1)}</h1>
          <p className="page-lede">{inline(content.heroText)}</p>
          <PageActions ctas={content.ctas} />
        </section>

        {plans ? (
          <Section id={plans.id} title={plans.title} lead={inline(plans.body)}>
            <div className="ss-set">
            <div className="ss-cards" data-columns="2">
              {planItems.map((item, i) => {
                const { name, price } = splitPlan(item);
                const free = item.body.match(/^(\$0)\. /);
                return (
                  <article key={item.title} className={i === 1 ? "plan-card plan-card-featured" : "plan-card"}>
                    {price || free ? (
                      <>
                        <h3>{name}</h3>
                        <p className="plan-price">{price ?? free?.[1]}</p>
                      </>
                    ) : (
                      <h3>{name}</h3>
                    )}
                    {/* The coming-soon fact is stated once, in the Plans lead
                        above the cards where the visitor decides; the cards
                        only mark which tier is live today. */}
                    {paidComingSoon && free ? (
                      <p className="plan-status">Available now</p>
                    ) : null}
                    <p className="plan-body">{inline(free ? item.body.slice(free[0].length) : item.body)}</p>
                    {/* Every tier for sale keeps its own checkout link in the
                        HTML, monthly and annual alike; the month / year
                        switch only shows one set at a time. */}
                    <ul className="plan-buy">
                      {item.title === "AI subscription"
                        ? subRows.map((r) => (
                          <li key={r.id} data-shipsite-plan-option="" data-product={r.id} data-billing={r.billing}>
                            <a href={`/api/pay/checkout?plan=${r.id}`} data-shipsite-checkout="" data-product={r.id}>
                              {r.name} — {r.price} {r.terms}
                            </a>
                          </li>
                        ))
                        : null}
                      {item.title === "One-time pack" ? (
                        <li data-shipsite-plan-option="" data-product={packRow.id}>
                          <a href={`/api/pay/checkout?plan=${packRow.id}`} data-shipsite-checkout="" data-product={packRow.id}>
                            {packRow.name} — {packRow.price} {packRow.terms}
                          </a>
                        </li>
                      ) : null}
                    </ul>
                  </article>
                );
              })}
            </div>
            </div>
          </Section>
        ) : null}

        {overview ? (
          <Section id={overview.id} title={overview.title} lead={inline(overview.body)} />
        ) : null}

        {comparison?.table ? (
          <Section id={comparison.id} title={comparison.title} lead={inline(comparison.body)}>
            <div className="ss-scroll">
              <table className="cmp-table">
                <caption className="ss-visually-hidden">{comparison.table.caption}</caption>
                <thead>
                  <tr>
                    <th scope="col">Feature</th>
                    {columns.map((c) => (
                      <th scope="col" key={c}>{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {comparison.table.rows.map((row) => (
                    <tr key={row.recordKey}>
                      {row.cells.map((cell, i) =>
                        i === 0 ? <th scope="row" key={i}>{cell}</th> : <td key={i}>{displayCell(row.recordKey, i, cell)}</td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {comparison.table.lastCheckedAt ? (
              <p className="uv-tabledate">Last updated: <time dateTime={comparison.table.lastCheckedAt}>{formatCheckedDate(comparison.table.lastCheckedAt)}</time></p>
            ) : null}
          </Section>
        ) : null}

        {checkout ? (
          <Section id={checkout.id} title={checkout.title} lead={inline(checkout.body)}>
            <p className="plan-body">
              <a href="/api/pay/portal" data-shipsite-billing-portal="">Manage billing or cancel</a> — your subscription or pack lives behind this billing portal link; questions first? Write to support.
            </p>
          </Section>
        ) : null}

        {content.faq?.length ? (
          <section className="page-faq" aria-labelledby="faq-title">
            <h2 id="faq-title">Questions about the plans</h2>
            {content.faq.map((f) => (
              <details key={f.question}>
                <summary>{f.question}</summary>
                <p>{inline(f.answer)}</p>
              </details>
            ))}
          </section>
        ) : null}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
