import type { Route, SiteConfig } from "@/lib/content";
import type { PageContent } from "@/lib/content";
import { Section, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import PageActions from "@/components/site/PageActions";
import ContactForm from "@/components/site/ContactForm";

type Props = { route: Route; content: PageContent; config: SiteConfig };

// /contact/ — a support page: the way in is the form itself, first, with what
// to send beside it; the three subjects follow in the order visitors raise them.
export default function ContactPage({ route, content, config }: Props) {
  const first = content.sections[0];
  const rest = content.sections.slice(1);
  return (
    <>
      <SiteHeader config={config} />
      <main id="main" className="uv-support">
        <section className="page-head" aria-labelledby="page-title">
          <h1 id="page-title">{inline(content.h1)}</h1>
          <p className="page-lede">{inline(content.heroText)}</p>
          <PageActions ctas={content.ctas?.map(cta => cta.href === "/contact/" ? {...cta, href: "#cf-name"} : cta)} />
        </section>

        <Section id="write" title="Write to the owner">
          {config.contactEmail ? (
            <p className="contact-email-line">
              Prefer plain email? Write to{" "}
              <a href={`mailto:${config.contactEmail}`}>{config.contactEmail}</a>; the form below reaches the same owner.
            </p>
          ) : null}
          <div className="contact-grid">
            <ContactForm />
            {first ? (
              <aside id={first.id} className="contact-aside">
                <h3>{first.title}</h3>
                <p>{inline(first.body)}</p>
                {first.items?.map((item) => (
                  <div key={item.title} className="contact-aside-item">
                    <h4>{item.title}</h4>
                    <p>{inline(item.body)}</p>
                  </div>
                ))}
              </aside>
            ) : null}
          </div>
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
