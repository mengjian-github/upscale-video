import type { Route, SiteConfig } from "@/lib/content";
import type { PageContent } from "@/lib/content";
import { Section, Closing, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import PageActions from "@/components/site/PageActions";

type Props = { route: Route; content: PageContent; config: SiteConfig };

// /methodology/ — the dated, repeatable local-processing check. The copy
// renders as written; the page only gives each section its structure: reading
// sections as prose, condition/log/limit lists as info items, the FAQ as
// details, and the last section as the closing hand-off to the tool and the
// neighbouring pages it names.
export default function MethodologyPage({ route, content, config }: Props) {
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

        {last ? (
          <Closing
            id={last.id}
            title={last.title}
            line={inline(last.body)}
            action={<a href="/">Open the upscaler</a>}
          />
        ) : null}

        <p className="related-note">
          When the goal is sharper, clearer output from a soft clip rather than a larger frame, the{" "}
          <a href="/video-enhancer/">video enhancer</a> applies this same checked pipeline with
          sharpening first. For how model-based tools differ from local resizing, see our{" "}
          <a href="/ai-video-upscaler/">ai video upscaler</a> breakdown.
        </p>

        {content.faq?.length ? (
          <section className="page-faq" aria-labelledby="faq-title">
            <h2 id="faq-title">Questions about the check</h2>
            {content.faq.map((f) => (
              <details key={f.question}>
                <summary>{f.question}</summary>
                <p>{inline(f.answer)}</p>
              </details>
            ))}
          </section>
        ) : null}

        <nav className="related-links" aria-label="Related pages">
          <ul>
            <li><a href="/ai-video-upscaler/">AI video upscaler: what it really does</a></li>
            <li><a href="/video-enhancer/">Video enhancer: sharpen soft clips locally</a></li>
            <li><a href="/">The free local upscaler</a></li>
            <li><a href="/privacy/">Privacy policy</a></li>
            <li><a href="/about/">About this site</a></li>
          </ul>
        </nav>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
