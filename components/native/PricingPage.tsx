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

// Checkout tier ids, matching the approved pricing contract and the
// /api/pay/checkout handler (data-product is the tier id checkout charges).
const CHECKOUT_TIER_BY_PLAN: Record<string, string> = {
  "AI Pro": "ai-pro",
  "AI Pro yearly": "ai-pro-annual",
  "AI Studio": "ai-studio",
  "AI Studio yearly": "ai-studio-annual",
  "Starter Pack": "starter-pack",
};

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
  function displayCell(key: string | undefined, index: number, cell: string) {
    if (key !== "cmp-batch" && key !== "cmp-queue") return cell;
    const item = planItems.find(it => splitPlan(it).name === columns[index-1]);
    if (key === "cmp-batch") return item?.body.match(/batch of up to (\d+) clips/i)?.[1] ?? cell;
    const queue = item?.body.match(/(standard|priority) queue/i)?.[1];
    return queue ? queue[0].toUpperCase() + queue.slice(1) : cell;
  }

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
                    {!free && !paidComingSoon && CHECKOUT_TIER_BY_PLAN[name] ? (
                      <a
                        className="ss-primary plan-cta"
                        href={`/api/pay/checkout?plan=${CHECKOUT_TIER_BY_PLAN[name]}`}
                        data-shipsite-checkout="true"
                        data-product={CHECKOUT_TIER_BY_PLAN[name]}
                      >
                        Choose {name}
                      </a>
                    ) : null}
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
            {/* Visible for every visitor, server-rendered, never gated on
                sign-in state or subscription status. */}
            <div className="ss-set">
              <p>
                <a className="ss-primary" href="/api/pay/portal" data-shipsite-billing-portal="true">Manage or cancel subscription</a>
              </p>
              <p>Sign in with the Google account you paid with to open your Stripe billing portal and cancel or update your subscription.</p>
            </div>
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
