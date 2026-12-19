import type { Route, SiteConfig } from "@/lib/content";
import type { PageContent } from "@/lib/content";
import { Section, Closing, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import PageActions from "@/components/site/PageActions";

type Props = { route: Route; content: PageContent; config: SiteConfig };

// /about/ — who runs this site and why the local tool exists. The reading
// sections carry it; the page ends by handing the reader to the tool itself.
export default function AboutPage({ route, content, config }: Props) {
  const sections = content.sections;
  const last = sections[sections.length - 1];
  const body = sections.slice(0, sections.length - 1);
  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <section className="page-head" aria-labelledby="page-title">
          <h1 id="page-title">{inline(content.h1)}</h1>
          <p className="page-lede">{inline(content.heroText)}</p>
          <PageActions ctas={content.ctas} />
        </section>

        {body.map((section) => (
          <Section key={section.id} id={section.id} title={section.title} lead={inline(section.body)}>
            {section.id === "how-it-works" && (
              <img src="/images/creator-review-desk.png" width="1128" height="332" style={{ height: "auto" }} loading="lazy" alt="Abstract pattern of cobalt and ink squares stepping from small to large on a pale sage ground" />
            )}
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
            {section.table ? (
              <figure className="ss-table-wrap">
                <table className="ss-table">
                  <caption>{section.table.caption}</caption>
                  <thead>
                    <tr>{section.table.columns.map((column) => <th key={column} scope="col">{column}</th>)}</tr>
                  </thead>
                  <tbody>
                    {section.table.rows.map((row, index) => (
                      <tr key={index}>{row.cells.map((cell, cellIndex) => <td key={cellIndex}>{inline(cell)}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </figure>
            ) : null}
          </Section>
        ))}

        {last ? (
          <Closing
            id={last.id}
            title={last.title}
            line={inline(last.body)}
            action={<a href="/">Open the upscaler</a>}
          />
        ) : null}
      </main>
      <SiteFooter config={config} />
    </>
  );
}
