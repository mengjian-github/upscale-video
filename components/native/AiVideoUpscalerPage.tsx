import { formatCheckedDate, type Route, type SiteConfig, type PageContent } from "@/lib/content";
import { Section, Closing, inline } from "@/components/Layout";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import PageActions from "@/components/site/PageActions";

type Props = { route: Route; content: PageContent; config: SiteConfig };

// /ai-video-upscaler/ — content page in the same family as /methodology/:
// the copy renders as written; the page only gives each section its
// structure and points the reader on to the methodology and the tool.
export default function AiVideoUpscalerPage({ route, content, config }: Props) {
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
          {content.lastCheckedAt ? (
            <p className="uv-tabledate">
              Last updated: <time dateTime={content.lastCheckedAt}>{formatCheckedDate(content.lastCheckedAt)}</time>
            </p>
          ) : null}
        </section>

        {body.map((section) => (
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

        {last ? (
          <Closing
            id={last.id}
            title={last.title}
            line={inline(last.body)}
            action={<a href="/">Open the free upscaler</a>}
          />
        ) : null}

        <p className="related-note">
          If your clip is soft rather than simply small — it needs sharper edges more than a bigger
          frame — the <a href="/video-enhancer/">video enhancer preset</a> walks the same local tool
          through a sharpen-first setup. If your clip came from Sora 2, the{" "}
          <a href="/sora-2-video-upscaler/">sora 2 video upscaler</a> guide takes a clip you have
          already exported from that generator through the same local tool.
        </p>

        {content.faq?.length ? (
          <section className="page-faq" aria-labelledby="faq-title">
            <h2 id="faq-title">Questions about AI video upscaling</h2>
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
            <li><a href="/methodology/">How the local upscaling works and what it checks</a></li>
            <li><a href="/">The free browser upscaler</a></li>
            <li><a href="/video-enhancer/">Video enhancer: sharpen soft clips locally</a></li>
            <li><a href="/sora-2-video-upscaler/">Sora 2 Video Upscaler</a></li>
            <li><a href="/pricing/">Pricing</a></li>
          </ul>
        </nav>
      </main>
      <SiteFooter config={config} />
    </>
  );
}
