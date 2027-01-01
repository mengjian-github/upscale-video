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

        {tool && (
          <section className="uv-section uv-content" id="local-tool" aria-labelledby="h-tool">
            <h2 id="h-tool">{inline(tool.title)}</h2>
            <div className="uv-section-split">
              <div className="uv-split-main">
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
              </div>
              {tool.table && (
                <div className="uv-split-aside">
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
                  {tool.table.lastCheckedAt && (
                    <p className="uv-tabledate">
                      Last updated: <time dateTime={tool.table.lastCheckedAt}>{formatCheckedDate(tool.table.lastCheckedAt)}</time>
                    </p>
                  )}
                </div>
              )}
            </div>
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
            <figure className="uv-pipeline">
              <div className="uv-flow">
                {["Your file", "Decode", "Resize to output", "Sharpen edges", "Split preview", "Export"].map((label) => (
                  <span className="uv-flow-step" key={label}>{label}</span>
                ))}
              </div>
              <figcaption>Every step of this pipeline runs inside your browser tab — the clip never leaves your device.</figcaption>
            </figure>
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
                      {it.sub?.length ? (
                        <ul className="uv-subpoints">
                          {it.sub.map((line) => (
                            <li key={line}>{inline(line)}</li>
                          ))}
                        </ul>
                      ) : null}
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
              {s.ledePoints?.length ? (
                <ul className="uv-subpoints">
                  {s.ledePoints.map((line) => (
                    <li key={line}>{inline(line)}</li>
                  ))}
                </ul>
              ) : null}
              <ul className="uv-points ss-grid">
                {(s.items ?? []).map((it) => (
                  <li key={it.title}>
                    <strong>{inline(it.title)}</strong>
                    <span>{inline(it.body)}</span>
                    {it.sub?.length ? (
                      <ul className="uv-subpoints">
                        {it.sub.map((line) => (
                          <li key={line}>{inline(line)}</li>
                        ))}
                      </ul>
                    ) : null}
                  </li>
                ))}
              </ul>
              {id === "export-and-check" && (
                <figure className="ss-stack">
                  <div className="ss-table-scroll">
                  <table className="ss-table">
                    <thead>
                      <tr><th scope="col">Export route</th><th scope="col">When your browser picks it</th><th scope="col">Sound in the file</th></tr>
                    </thead>
                    <tbody>
                      <tr><th scope="row">MP4</th><td>First choice wherever the browser can write it</td><td>Where supported, check the saved file</td></tr>
                      <tr><th scope="row">WebM</th><td>Where MP4 is not supported</td><td>Where supported, check the saved file</td></tr>
                      <tr><th scope="row">GIF</th><td>Short preview, up to 8 seconds</td><td>None — the tool says so when it applies</td></tr>
                    </tbody>
                  </table>
                  </div>
                  <figcaption>The result line names the route you got and whether sound was kept, so check it before you close the tab.</figcaption>
                </figure>
              )}
              {id === "before-after-480p-1080p" && (
                <div className="ss-flow">
                  <h3>How the current tool fits a narrow picture</h3>
                  <p>Upscale Video centered our 640 × 480 test clip in a 1920 × 1080 frame. The picture occupied 1440 × 1080 pixels, with 240 pixels of black on each side. A red square stayed square in both exports.</p>
                  <h3>Older version: how stretching changed the Apollo image</h3>
                  <figure className="ss-stack">
                    <div className="ss-grid">
                      {[480, 1080].map((height) => (
                        <div key={height}>
                          <strong>{height === 480 ? "Original · 640 × 480" : "Earlier export · 1920 × 1080"}</strong>
                          <div style={{ position: "relative" }}>
                            <img src={`/images/apollo-${height}.webp`} loading="lazy"
                              width={height === 480 ? 640 : 1920} height={height}
                              style={{ display: "block", height: "auto" }}
                              alt={height === 480 ? "Round outline in the center of the Apollo footage" : "The same outline widened into an oval, with the dark margins still visible"} />
                            <svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none"
                              style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
                              fill="none" stroke="white" strokeWidth="0.7">
                              <path d="M2 12V3H9 M91 3H98V12 M2 88V97H9 M91 97H98V88" />
                              <path stroke="#ffdc54" d="M7 50H17L14 46M17 50L14 54 M88 50H77L80 46M77 50L80 54" />
                            </svg>
                          </div>
                        </div>
                      ))}
                    </div>
                    <figcaption>These stills show the earlier behavior. White brackets mark the frame edges. The dark margins were already in the clip. Follow the yellow arrows to the round outline: it measures about 366 × 369 pixels in the original and 1,099 × 829 in the export.</figcaption>
                  </figure>
                  <p className="uv-sectionlede">Source: <a href="https://images.nasa.gov/details/KSC-19940705-MH-NAS01-0001-Apollo_11_25th_Historical_Footage_and_Broll-B_0905">NASA Kennedy Space Center, Apollo 11 historical footage</a>. Before loading the clip, we trimmed eight pixels from each side of the 720 × 480 recording and converted the active picture to 640 × 480 square pixels. Both stills show the same moment, exported with the light sharpening the preset uses.</p>
                  <p className="uv-sectionlede">To upscale video to 1080p on your device, <a href="#tool">choose your own 4:3 clip</a>. Set <strong>Output size</strong> to 1080p and use <strong>Play preview</strong> to find a wheel or clock. Select <strong>Upscale my video</strong>, then <strong>Export result</strong>. Pause both files at the same moment. Are the same details visible at each edge? Is the wheel or clock still round?</p>
                </div>
              )}
              {id === "what-1080p-can-do" && (
                <div className="ss-flow">
                  <h3>What changes when you turn up sharpening?</h3>
                  <p>Our <a href="/methodology/">local video upscaling methodology</a> is simple: resize the frame in your browser, then increase contrast along existing edges. Look at the boundary between blue and pink. It looks crisper with sharpening, but no setting can recover detail the camera missed.</p>
                  <figure className="ss-stack">
                    <div className="ss-repel" data-nowrap="">
                      {[0, 100].map((amount) => (
                        <div key={amount}>
                          <strong>{amount === 0 ? "Off · 0%" : "On · 100%"}</strong>
                          <img src={`/images/sample-720p-${amount}.webp`} width={384} height={240} style={{ display: "block", height: "auto" }} loading="lazy" alt={`Blue and pink sample pattern at ${amount}% sharpening`} />
                        </div>
                      ))}
                    </div>
                    <figcaption>360p sample at 0:01 · Both outputs are 1280 × 720. Each crop starts 800 pixels from the left and 480 from the top and shows the same 128 × 80 pixels.</figcaption>
                  </figure>
                  <ol className="uv-steps">
                    <li>Choose <strong>Try a sample</strong> and set Output size to 720p.</li>
                    <li>Play the preview and pause about one second in. Drag the split left to see more of the processed side.</li>
                    <li>Keep the frame paused. Move the Sharpening slider from 0% to 100% and watch the same edge on the right.</li>
                  </ol>
                  <p>In Upscale Video, the split preview shows the original on the left and the current result on the right. The crops above compare two 720p results, so only sharpening changes.</p>
                </div>
              )}
              {id === "set-the-1080p-preset" && (
                <div className="ss-flow">
                  <section className="ss-flow">
                    <h3>720p or 1080p for a 480p clip?</h3>
                    <p className="uv-sectionlede">Start with 720p for a phone or a small embedded player. If captions read clearly and edges look smooth at playback size, there’s little reason to go larger.</p>
                    <p className="uv-sectionlede">Choose 1080p for a Full HD TV or a 1920 × 1080 editing project. Going from 480p to 1080p gives you a larger frame, but it won’t bring back missing detail.</p>
                  </section>
                  <section className="ss-flow">
                    <h3>Earlier 720p and 1080p exports at the same display size</h3>
                    <figure className="ss-stack">
                      <div className="ss-grid">
                        {[720, 1080].map(height => (
                          <div key={height}>
                            <strong>{height}p · 40% sharpening</strong>
                            <img src={`/images/apollo-export-${height}p.webp`} loading="lazy"
                              width={height === 720 ? 1280 : 1920} height={height}
                              style={{ display: "block", height: "auto" }}
                              alt={`Apollo frame at ${height}p with the central outline stretched horizontally`} />
                          </div>
                        ))}
                      </div>
                      <figcaption>Historical comparison: both images came from the older tool. It stretched a 640 × 480 picture at both sizes. The oval shows what to watch for when you compare shapes in your own export.</figcaption>
                    </figure>
                    <ol className="uv-steps">
                      <li><a href="#tool">Choose a local video</a>, select 720p and leave Sharpening at its starting value. Play the preview and pause on a detail like a subtitle.</li>
                      <li>After exporting the 720p version, switch to 1080p, leave sharpening alone and repeat the preview and export.</li>
                      <li>Pause both files at the same moment in the same player window. Check the letter edges for bright outlines, then play both at normal speed on your intended screen.</li>
                    </ol>
                  </section>
                </div>
              )}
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
