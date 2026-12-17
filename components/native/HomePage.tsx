import VideoUpscaler from "./VideoUpscaler";
import { inline } from "@/components/Layout";
import { formatCheckedDate } from "@/lib/content";
import { SiteFooter, SiteHeader } from "../site/SiteChrome";
import { uiStringsFor } from "../../lib/ui-strings";
import type { NativeRouteProps } from "./registry";

export default function HomePage({ content, config, route }: NativeRouteProps) {
  const t = uiStringsFor(config.language || "en");
  const c = content;
  const tool = c.sections.find((s) => s.id === "tool");
  const connectionTest = c.sections.find((s) => s.id === "connection-test");
  const offlineTestLimits = c.sections.find((s) => s.id === "offline-test-limits");
  const how = c.sections.find((s) => s.id === "how-it-works");
  const examples = c.sections.find((s) => s.id === "examples");
  const limits = c.sections.find((s) => s.id === "limits");
  const getStarted = c.sections.find((s) => s.id === "get-started");

  return (
    <>
      <SiteHeader route={route} config={config} />
      <main id="main">
        <div className="ss-hero uv-hero" id="tool">
          <div className="uv-content uv-hero-inner">
            <h1 className="uv-h1">{inline(c.h1)}</h1>
            <p className="uv-lede">{t.subtitle}</p>
            <VideoUpscaler strings={t} />
          </div>
        </div>

        {connectionTest && (
          <section className="uv-section uv-content" id={connectionTest.id} aria-labelledby="h-connection-test">
            <h2 id="h-connection-test">{inline(connectionTest.title)}</h2>
            <p className="uv-sectionlede">{inline(connectionTest.body)}</p>
            <ol className="uv-steps">
              {(connectionTest.steps ?? []).map((step, index) => (
                <li key={step.title}>
                  <span className="uv-stepnum" aria-hidden="true">{index + 1}</span>
                  <div>
                    <h3>{inline(step.title)}</h3>
                    <p>{inline(step.body)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}

        {offlineTestLimits && (
          <section className="uv-section uv-content" id={offlineTestLimits.id} aria-labelledby="h-offline-test-limits">
            <h2 id="h-offline-test-limits">{inline(offlineTestLimits.title)}</h2>
            <p className="uv-sectionlede">{inline(offlineTestLimits.body)}</p>
            <ul className="uv-points">
              {(offlineTestLimits.items ?? []).map((item) => (
                <li key={item.title}>
                  <strong>{inline(item.title)}</strong>
                  <span>{inline(item.body)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {tool && (
          <section className="uv-section uv-content" id="local-tool" aria-labelledby="h-tool">
            <h2 id="h-tool">{inline(tool.title)}</h2>
            <p className="uv-sectionlede">{inline(c.heroText)}</p>
            <p className="uv-sectionlede">{inline(tool.body)}</p>
            <ul className="uv-points">
              {(tool.items ?? []).map((it) => (
                <li key={it.title}>
                  <strong>{inline(it.title)}</strong>
                  <span>{inline(it.body)}</span>
                </li>
              ))}
            </ul>
            {tool.table && (
              <figure className="uv-tablewrap">
                <table className="uv-table">
                  <caption>{tool.table.caption}</caption>
                  <thead>
                    <tr>
                      {tool.table.columns.map((col) => (
                        <th key={col} scope="col">{col}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {tool.table.rows.map((r) => (
                      <tr key={r.recordKey ?? r.cells[0]}>
                        {r.cells.map((cell, i) => (
                          <td key={i}>{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </figure>
            )}
            {tool.table?.lastCheckedAt && (
              <p className="uv-tabledate">
                Last updated: <time dateTime={tool.table.lastCheckedAt}>{formatCheckedDate(tool.table.lastCheckedAt)}</time>
              </p>
            )}
          </section>
        )}

        {how && (
          <section className="uv-section uv-content" id={how.id} aria-labelledby="h-how">
            <h2 id="h-how">{inline(how.title)}</h2>
            <p className="uv-sectionlede">{inline(how.body)}</p>
            <ol className="uv-steps">
              {(how.steps ?? []).map((s, i) => (
                <li key={s.title}>
                  <span className="uv-stepnum" aria-hidden="true">{i + 1}</span>
                  <div>
                    <strong>{inline(s.title)}</strong>
                    <p>{inline(s.body)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        )}

        {(examples || limits) && (
          <div className="uv-section uv-section-split uv-content">
            {examples && (
              <section id={examples.id} aria-labelledby="h-examples" className="uv-split-main">
                <h2 id="h-examples">{inline(examples.title)}</h2>
                <p className="uv-sectionlede">{inline(examples.body)}</p>
                <ul className="uv-registrations">
                  {(examples.items ?? []).map((it) => (
                    <li key={it.title}>
                      <span className="uv-tooth" aria-hidden="true">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <i key={i} style={{ height: 6 + ((i * 7) % 14) }} />
                        ))}
                      </span>
                      <div>
                        <strong>{inline(it.title)}</strong>
                        <p>{inline(it.body)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {limits && (
              <section id={limits.id} aria-labelledby="h-limits" className="uv-split-aside">
                <h2 id="h-limits">{inline(limits.title)}</h2>
                <p className="uv-sectionlede">{inline(limits.body)}</p>
                <ul className="uv-points uv-points-quiet">
                  {(limits.items ?? []).map((it) => (
                    <li key={it.title}>
                      <strong>{inline(it.title)}</strong>
                      <span>{inline(it.body)}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}

        {(["before-after-480p-1080p", "what-1080p-can-do", "set-the-1080p-preset", "export-and-check"] as const).map((id) => {
          const s = c.sections.find((x) => x.id === id);
          if (!s) return null;
          return (
            <section key={id} className="uv-section uv-content" id={s.id} aria-labelledby={`h-${s.id}`}>
              <h2 id={`h-${s.id}`}>{inline(s.title)}</h2>
              <p className="uv-sectionlede">{inline(s.body)}</p>
              <ul className="uv-points">
                {(s.items ?? []).map((it) => (
                  <li key={it.title}>
                    <strong>{inline(it.title)}</strong>
                    <span>{inline(it.body)}</span>
                  </li>
                ))}
              </ul>
              {s.handoff && <p className="uv-handoff">{inline(s.handoff)}</p>}
            </section>
          );
        })}

        <section className="uv-section uv-content" id="section-faq" aria-labelledby="h-faq">
          <h2 id="h-faq">Questions people ask</h2>
          <div className="uv-faq">
            {(c.faq ?? []).map((q) => (
              <details key={q.question}>
                <summary>{q.question}</summary>
                <p>{inline(q.answer)}</p>
              </details>
            ))}
          </div>
        </section>

        {getStarted && (
          <section className="uv-section uv-content uv-closing" id={getStarted.id} aria-labelledby="h-get-started">
            <h2 id="h-get-started">{inline(getStarted.title)}</h2>
            <p>{inline(getStarted.body)}</p>
            <p>
              <a className="ss-secondary uv-closinglink" href="#tool">
                {c.ctas.find((x) => x.primary)?.label ?? "Upscale a video now"}
              </a>
            </p>
          </section>
        )}

      </main>
      <SiteFooter route={route} config={config} />
    </>
  );
}
