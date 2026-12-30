import Link from "next/link";
import { Cards, Section, inline } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import PageActions from "@/components/site/PageActions";
import { uiStringsFor } from "@/lib/ui-strings";
import VideoUpscaler from "./VideoUpscaler";
import type { NativeRouteProps } from "./registry";

export default function Sora2VideoUpscalerPage({ content, config, route }: NativeRouteProps) {
  const t = uiStringsFor(config.language || "en");
  const sections = content.sections ?? [];
  const tool = sections.find((section) => section.id === "tool");
  const closing = sections.find((section) => section.id === "final-cta");
  const body = sections.filter((section) => section.id !== "tool" && section.id !== "final-cta");

  return (
    <>
      <SiteHeader route={route} config={config} />
      <main id="main">
        <section className="page-head" aria-labelledby="page-title">
          <h1 id="page-title">{content.h1}</h1>
          <p className="ss-lead lead">{inline(content.heroText)}</p>
          {content.lastCheckedAt ? (
            <p className="uv-tabledate">
              Last updated: <time dateTime={content.lastCheckedAt}>{content.lastCheckedAt}</time>
            </p>
          ) : null}
          <PageActions
            ctas={content.ctas.map((cta) => ({
              ...cta,
              href: cta.href === route.path ? (cta.primary ? "#tool" : "#final-cta") : cta.href,
            }))}
          />
        </section>

        {tool ? (
          <Section id={tool.id} title={tool.title} lead={inline(tool.body)}>
            <div className="uv-content">
              <VideoUpscaler strings={t} />
            </div>
          </Section>
        ) : null}

        {body.map((section) => (
          <Section key={section.id} id={section.id} title={section.title} lead={inline(section.body)}>
            {section.items?.length ? (
              <Cards>
                {section.items.map((item) => (
                  <div key={item.title} className="ss-card">
                    <h3>{inline(item.title)}</h3>
                    <p>{inline(item.body)}</p>
                  </div>
                ))}
              </Cards>
            ) : null}
          </Section>
        ))}

        {content.faq?.length ? (
          <section className="page-faq" aria-labelledby="faq-title">
            <h2 id="faq-title">Questions about the Sora 2 video upscaler</h2>
            {content.faq.map((entry) => (
              <details key={entry.question}>
                <summary>{entry.question}</summary>
                <p>{inline(entry.answer)}</p>
              </details>
            ))}
          </section>
        ) : null}

        {closing ? (
          <section className="page-faq" id={closing.id} aria-labelledby="closing-title">
            <h2 id="closing-title">{closing.title}</h2>
            <p className="ss-lead lead">{inline(closing.body)}</p>
            <p className="ss-closing-action">
              <Link className="ss-primary" href="#tool">{content.ctas[0]?.label ?? "Open the Sora 2 video upscaler"}</Link>
            </p>
          </section>
        ) : null}
      </main>
      <SiteFooter route={route} config={config} />
    </>
  );
}
