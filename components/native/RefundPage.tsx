import type { Route, SiteConfig } from "@/lib/content";
import type { PageContent } from "@/lib/content";
import { Section, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import PageActions from "@/components/site/PageActions";
import ContactForm from "@/components/site/ContactForm";

type Props = { route: Route; content: PageContent; config: SiteConfig };

// /refund/ — one message is all a refund request takes: what to send first,
// then the form itself, then what happens next.
export default function RefundPage({ route, content, config }: Props) {
  const first = content.sections[0];
  const rest = content.sections.slice(1);
  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <section className="page-head" aria-labelledby="page-title">
          <h1 id="page-title">{inline(content.h1)}</h1>
          <p className="page-lede">{inline(content.heroText)}</p>
          <PageActions ctas={content.ctas} />
        </section>

        {first ? (
          <Section id={first.id} title={first.title} lead={inline(first.body)}>
            {first.items?.length ? (
              <div className="info-list">
                {first.items.map((item) => (
                  <div key={item.title} className="info-item">
                    <h3>{item.title}</h3>
                    <p>{inline(item.body)}</p>
                  </div>
                ))}
              </div>
            ) : null}
          </Section>
        ) : null}

        <Section id="send" title="Send the request" lead="The same form the contact page uses; name it a refund request in the first line and it reaches the same owner, read against the refund policy.">
          <ContactForm heading="Request a refund" />
        </Section>

        {rest.map((section) => (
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
