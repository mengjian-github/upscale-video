import Link from "next/link";
import { Closing, Faq, Points, Section } from "@/components/Layout";
import { SiteFooter, SiteHeader } from "@/components/site/SiteChrome";
import { uiStringsFor } from "@/lib/ui-strings";
import type { PageContent } from "@/lib/content";
import VideoUpscaler from "./VideoUpscaler";
import type { NativeRouteProps } from "./registry";

type SectionData = NonNullable<PageContent["sections"]>[number];
type TableData = NonNullable<SectionData["table"]>;

function DataTable({ table }: { table: TableData }) {
  return (
    <div className="ss-scroll">
      <table>
        {table.caption ? <caption>{table.caption}</caption> : null}
        <thead>
          <tr>
            {table.columns.map((column) => (
              <th key={column} scope="col">{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {table.rows.map((row, index) => (
            <tr key={index}>
              {row.cells.map((cell, cellIndex) => (
                <td key={cellIndex}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function NewPage({ content, config, route }: NativeRouteProps) {
  const t = uiStringsFor(config.language || "en");
  const sections = content.sections ?? [];
  const tool = sections.find((section) => section.id === "local-tool");
  const faqSection = sections.find((section) => section.id === "faq");
  const closing = sections.find((section) => section.id === "final-cta");
  const body = sections.filter(
    (section) => section.id !== "local-tool" && section.id !== "faq" && section.id !== "final-cta",
  );

  return (
    <>
      <SiteHeader route={route} config={config} />
      <main id="main">
        {/* The first screen: the H1, one short hint, then the tool itself. */}
        <div className="ss-hero uv-hero" id="tool">
          <div className="uv-content uv-hero-inner">
            <h1 className="uv-h1" id="page-title">{content.h1}</h1>
            <p className="uv-lede">{content.heroText}</p>
            <VideoUpscaler strings={t} />
          </div>
        </div>

        {tool ? (
          <Section id={tool.id} title={tool.title} lead={tool.body}>
            {content.lastCheckedAt ? (
              <p className="uv-tabledate">
                Last tested: <time dateTime={content.lastCheckedAt}>{content.lastCheckedAt}</time>
              </p>
            ) : null}
          </Section>
        ) : null}

        {body.map((section) => (
          <Section key={section.id} id={section.id} title={section.title} lead={section.body || undefined}>
            {section.items?.length ? (
              <Points items={section.items.map((item) => ({ title: item.title, body: item.body }))} />
            ) : null}
            {section.steps?.length ? (
              <Points ordered items={section.steps.map((step) => ({ title: step.title, body: step.body }))} />
            ) : null}
            {section.table ? <DataTable table={section.table} /> : null}
          </Section>
        ))}

        {content.faq?.length ? (
          <Section id={faqSection?.id ?? "faq"} title={faqSection?.title}>
            <Faq items={content.faq.map((entry) => ({ question: entry.question, answer: entry.answer }))} />
          </Section>
        ) : null}

        <nav className="related-links" aria-label="Related pages">
          <ul>
            <li><Link href="/">Upscale Video</Link></li>
            <li><Link href="/video-enhancer/">Video Enhancer</Link></li>
            <li><Link href="/methodology/">Methodology</Link></li>
          </ul>
        </nav>

        {closing ? (
          <Closing
            id={closing.id}
            title={closing.title}
            line={closing.body}
            action={<Link className="ss-primary" href="#tool">{content.ctas?.[0]?.label ?? t.chooseFile}</Link>}
          />
        ) : null}
      </main>
      <SiteFooter route={route} config={config} />
    </>
  );
}
