import type { Route, SiteConfig, PageContent } from "@/lib/content";
import { Section, Closing } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import PageActions from "@/components/site/PageActions";
import VideoUpscaler from "./VideoUpscaler";
import { uiStringsFor } from "@/lib/ui-strings";
import { Fragment, type ReactNode } from "react";

type Props = { route: Route; content: PageContent; config: SiteConfig };

// The copy names its own internal pages with bare paths and Markdown links.
// Render both forms as anchors while leaving all other words exactly as written.
const PAGE_PATHS = ["/ai-video-upscaler/", "/methodology/", "/video-enhancer/"];
function withLinks(text: string): ReactNode {
  const pattern = new RegExp(`(\\[[^\\]]+\\]\\([^)]+\\)|${PAGE_PATHS.join("|")})`, "g");
  const parts = text.split(pattern);
  return parts.map((part, i) => {
    const markdownLink = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (markdownLink) return <a key={i} href={markdownLink[2]}>{markdownLink[1]}</a>;
    return PAGE_PATHS.includes(part) ? <a key={i} href={part}>{part}</a> : <Fragment key={i}>{part}</Fragment>;
  });
}

// /video-enhancer/ — tool_variant in the same family as /methodology/ and
// /ai-video-upscaler/: the copy renders as written; the "tool" section
// carries the live upscaler already preset for soft-clip enhancement.
export default function VideoEnhancerPage({ route, content, config }: Props) {
  const t = uiStringsFor(config.language || "en");
  const sections = content.sections;
  const last = sections[sections.length - 1];
  const body = sections.slice(0, sections.length - 1);
  return (
    <>
      <SiteHeader config={config} />
      <main id="main">
        <section className="page-head" aria-labelledby="page-title">
          <h1 id="page-title">{content.h1}</h1>
          <PageActions
            ctas={content.ctas.map((cta) => ({ ...cta, href: cta.href === route.path ? "#tool" : cta.href }))}
          />
        </section>

        {body.map((section) => (
          <Section key={section.id} id={section.id} title={section.title}
            lead={section.id === "tool" ? undefined : withLinks(section.body)}>
            {section.id === "tool" ? (
              <>
                <div className="uv-content">
                  <VideoUpscaler strings={t} />
                </div>
                {content.lastCheckedAt ? (
                  <p className="uv-tabledate">Last updated: <time dateTime={content.lastCheckedAt}>{content.lastCheckedAt}</time></p>
                ) : null}
                <p className="ss-lead lead">{withLinks(content.heroText)}</p>
                <p className="ss-lead lead">{withLinks(section.body)}</p>
              </>
            ) : null}
            {section.items?.length ? (
              <div className="info-list">
                {section.items.map((item) => (
                  <div key={item.title} className="info-item">
                    <h3>{item.title}</h3>
                    <p>{withLinks(item.body)}</p>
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
                      <tr key={index}>{row.cells.map((cell, cellIndex) => <td key={cellIndex}>{withLinks(cell)}</td>)}</tr>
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
            line={withLinks(last.body)}
            action={<a href="#tool">Back to the enhancer</a>}
          />
        ) : null}

        {content.faq?.length ? (
          <section className="page-faq" aria-labelledby="faq-title">
            <h2 id="faq-title">Questions about the video enhancer</h2>
            {content.faq.map((f) => (
              <details key={f.question}>
                <summary>{f.question}</summary>
                <p>{withLinks(f.answer)}</p>
              </details>
            ))}
          </section>
        ) : null}

        <nav className="related-links" aria-label="Related pages">
          <ul>
            <li><a href="/ai-video-upscaler/">AI video upscaler: what it really does</a></li>
            <li><a href="/sora-2-video-upscaler/">Sora 2 Video Upscaler</a></li>
            <li><a href="/new-page/">Free video upscaler with no watermark on export</a></li>
            <li><a href="/methodology/">How the local upscaling works and what it checks</a></li>
            <li><a href="/">The free local upscaler</a></li>
          </ul>
        </nav>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
