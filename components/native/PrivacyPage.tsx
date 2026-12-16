import type { Route, SiteConfig } from "@/lib/content";
import type { PageContent } from "@/lib/content";
import { Section, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import PageActions from "@/components/site/PageActions";

type Props = { route: Route; content: PageContent; config: SiteConfig };

// /privacy/ — the policy, as a document: what the site stores and what it
// never does, section by section in the approved order.
export default function PrivacyPage({ route, content, config }: Props) {
  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <section className="page-head" aria-labelledby="page-title">
          <p className="page-kicker">Privacy Policy</p>
          <h1 id="page-title">{inline(content.h1)}</h1>
          <p className="page-lede">{inline(content.heroText)}</p>
          <PageActions ctas={content.ctas} />
        </section>

        {content.sections.map((section) => (
          <Section key={section.id} id={section.id} title={section.title} lead={inline(section.body)}>
            {section.items?.length ? (
              <div className="info-list">
                {section.items.map((item) => (
                  <div key={item.title} className="info-item">
                    <h3>{item.title}</h3>
                    <p>{inline(item.body)}</p>
                  </div>
                ))}
              </div>
            ) : null}
          </Section>
        ))}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
