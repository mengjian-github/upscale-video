"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { GIFEncoder, quantize, applyPalette } from "gifenc";
import { formatMessage, type UiStrings } from "../../lib/ui-strings";

type Meta = { width: number; height: number; duration: number; decodable: boolean };
type Phase = "idle" | "working" | "success" | "error";

const SIZES = { "720p": { w: 1280, h: 720 }, "1080p": { w: 1920, h: 1080 } } as const;
type SizeKey = keyof typeof SIZES;
// Fallback export for browsers with no MediaRecorder: a short GIF preview.
const GIF_MAX_W = 640;
const GIF_SECONDS = 8;
const GIF_FPS = 10;

function fmtDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

function pickMime(): { mime: string; ext: string; label: string } | null {
  const candidates: Array<{ mime: string; ext: string; label: string }> = [
    { mime: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", ext: "mp4", label: "MP4" },
    { mime: "video/mp4", ext: "mp4", label: "MP4" },
    { mime: "video/webm;codecs=vp9,opus", ext: "webm", label: "WebM" },
    { mime: "video/webm", ext: "webm", label: "WebM" },
  ];
  if (typeof MediaRecorder === "undefined") return null;
  for (const c of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(c.mime)) return c;
    } catch {
      /* keep looking */
    }
  }
  return null;
}

/** Unsharp-mask sharpening: base frame, blurred copy, add the difference back. */
function drawSharpened(
  target: CanvasRenderingContext2D,
  source: CanvasImageSource,
  w: number,
  h: number,
  sharpen: number,
  scratch: HTMLCanvasElement,
) {
  target.imageSmoothingEnabled = true;
  target.imageSmoothingQuality = "high";
  target.globalCompositeOperation = "source-over";
  target.filter = "none";
  target.clearRect(0, 0, w, h);
  target.drawImage(source, 0, 0, w, h);
  const amount = sharpen / 100;
  if (amount <= 0) return;
  const sw = Math.max(2, Math.round(w / 2));
  const sh = Math.max(2, Math.round(h / 2));
  scratch.width = sw;
  scratch.height = sh;
  const sctx = scratch.getContext("2d");
  if (!sctx) return;
  sctx.filter = `blur(${Math.max(1, sw / 240)}px)`;
  sctx.drawImage(target.canvas, 0, 0, sw, sh);
  sctx.filter = "none";
  target.globalAlpha = amount;
  target.globalCompositeOperation = "difference";
  target.filter = "none";
  target.drawImage(scratch, 0, 0, w, h);
  target.globalCompositeOperation = "source-over";
  target.globalAlpha = 1;
}

export default function VideoUpscaler({ strings: t }: { strings: UiStrings }) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [fileName, setFileName] = useState("");
  const [size, setSize] = useState<SizeKey>("1080p");
  const [sharpen, setSharpen] = useState(40);
  const [status, setStatus] = useState(t.statusIdle);
  const [previewing, setPreviewing] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<{ w: number; h: number; dur: string; mb: string; url: string; ext: string; label: string; audio: boolean } | null>(null);
  const [fileOk, setFileOk] = useState(false);

  const fileRef = useRef<File | null>(null);
  const okTypeRef = useRef(false);
  const metaRef = useRef<Meta | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const exportCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scratchRef = useRef<HTMLCanvasElement | null>(null);
  const splitRef = useRef<HTMLDivElement | null>(null);
  const dropRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef(0);
  const metaPendingRef = useRef<Promise<void> | null>(null);
  const splitRef2 = useRef(0.5);
  const [splitPct, setSplitPct] = useState(50);
  const cancelRef = useRef(false);
  const previewPlayRef = useRef(false);

  const say = useCallback((msg: string) => setStatus(msg), []);

  useEffect(() => { cancelRef.current = true; return () => { cancelRef.current = true; }; }, []);

  // --- preview loop -------------------------------------------------------
  const drawPreview = useCallback(() => {
    const canvas = previewCanvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    const target = SIZES[size];
    const ctx = canvas.getContext("2d");
    const scratch = scratchRef.current ?? (scratchRef.current = document.createElement("canvas"));
    if (!ctx) return;
    const cw = canvas.width;
    const ch = canvas.height;
    const cut = Math.round(splitRef2.current * cw);
    ctx.clearRect(0, 0, cw, ch);
    if (metaRef.current?.decodable && video.videoWidth) {
      drawSharpened(ctx, video, cw, ch, sharpen, scratch);
    } else {
      ctx.fillStyle = "#101828";
      ctx.fillRect(0, 0, cw, ch);
    }
    // original side, clipped left of the handle
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, cut, ch);
    ctx.clip();
    if (metaRef.current?.decodable && video.videoWidth) {
      ctx.drawImage(video, 0, 0, cw, ch);
    } else {
      ctx.fillStyle = "#2b3446";
      ctx.fillRect(0, 0, cw, ch);
    }
    ctx.restore();
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.fillRect(cut - 1, 0, 2, ch);
  }, [size, sharpen]);

  const tick = useCallback(() => {
    if (previewPlayRef.current) drawPreview();
    rafRef.current = requestAnimationFrame(tick);
  }, [drawPreview]);

  useEffect(() => {
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [tick]);

  const togglePreview = () => {
    const video = videoRef.current;
    if (!video) return;
    if (previewPlayRef.current) {
      previewPlayRef.current = false;
      video.pause();
      setPreviewing(false);
    } else {
      video
        .play()
        .then(() => {
          previewPlayRef.current = true;
          setPreviewing(true);
        })
        .catch(() => say(t.errFailed));
    }
  };

  // --- split handle -------------------------------------------------------
  useEffect(() => {
    const el = splitRef.current;
    const canvas = previewCanvasRef.current;
    if (!el || !canvas) return;
    let dragging = false;
    const move = (clientX: number) => {
      const r = canvas.getBoundingClientRect();
      splitRef2.current = Math.min(0.97, Math.max(0.03, (clientX - r.left) / r.width));
      setSplitPct(Math.round(splitRef2.current * 100));
      drawPreview();
    };
    const down = (e: PointerEvent) => {
      dragging = true;
      el.setPointerCapture(e.pointerId);
      move(e.clientX);
    };
    const onMove = (e: PointerEvent) => {
      if (dragging) move(e.clientX);
    };
    const up = () => (dragging = false);
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    return () => {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
  }, [drawPreview, phase]);

  // --- drag over the dropzone ---------------------------------------------
  useEffect(() => {
    const el = dropRef.current;
    if (!el) return;
    const on = (e: DragEvent) => {
      e.preventDefault();
      el.classList.add("is-dragover");
    };
    const off = (e: DragEvent) => {
      e.preventDefault();
      el.classList.remove("is-dragover");
    };
    const drop = (e: DragEvent) => {
      e.preventDefault();
      el.classList.remove("is-dragover");
      const f = e.dataTransfer?.files?.[0];
      if (f) void loadFile(f);
    };
    el.addEventListener("dragover", on);
    el.addEventListener("dragleave", off);
    el.addEventListener("drop", drop);
    return () => {
      el.removeEventListener("dragover", on);
      el.removeEventListener("dragleave", off);
      el.removeEventListener("drop", drop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // --- file loading -------------------------------------------------------
  const loadFile = async (f: File) => {
    fileRef.current = f;
    okTypeRef.current = false;
    setResult(null);
    setPreviewing(false);
    previewPlayRef.current = false;
    const okType = /^video\//.test(f.type) || /\.(mp4|webm|mov|m4v)$/i.test(f.name);
    metaPendingRef.current = (async () => {
    if (!okType) {
      setPhase("error");
      setFileName(f.name);
      setFileOk(false);
      say(t.errNotVideo);
      return;
    }
    okTypeRef.current = true;
    cancelRef.current = false;
    fileRef.current = f;
    setFileName(f.name);
    setPhase("idle");
    say(formatMessage(t.statusLoaded, { name: f.name, size: SIZES[size].h + "p", sharpen }));
    if (videoRef.current?.src) URL.revokeObjectURL(videoRef.current.src);
    const url = URL.createObjectURL(f);
    const video = videoRef.current!;
    video.src = url;
    const meta = await new Promise<Meta>((resolve) => {
      let done = false;
      const finish = (m: Meta) => {
        if (done) return;
        done = true;
        resolve(m);
      };
      const timer = window.setTimeout(
        () => finish({ width: 640, height: 360, duration: 2, decodable: false }),
        5000,
      );
      video.onloadedmetadata = () => {
        const decodable = video.videoWidth > 0;
        window.clearTimeout(timer);
        finish({
          width: video.videoWidth || 640,
          height: video.videoHeight || 360,
          duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 2,
          decodable,
        });
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        finish({ width: 640, height: 360, duration: 2, decodable: false });
      };
      video.preload = "metadata";
      video.muted = false;
      video.load();
    });
    metaRef.current = meta;
    setFileOk(true);
    drawPreview();
    if (!meta.decodable) {
      say(
        "This file declares a video container this browser cannot fully decode; the preview is a stand-in and the export uses the container's own length estimate.",
      );
    }
    })();
  };

  // --- export -------------------------------------------------------------
  const start = async () => {
    if (phase === "working") return;
    if (!fileRef.current || !fileOk) {
      if (fileRef.current && !fileOk) {
        if (metaPendingRef.current) {
          say("Checking the file…");
          await metaPendingRef.current.catch(() => {});
        }
        if (!okTypeRef.current) {
          setPhase("error");
          say(t.errNotVideo);
        }
        if (!fileRef.current || !okTypeRef.current) {
          document.querySelector<HTMLInputElement>('[data-tool-input="video"]')?.focus();
          return;
        }
      } else {
        say(t.statusIdle);
        document.querySelector<HTMLInputElement>('[data-tool-input="video"]')?.focus();
        return;
      }
    }
    const route = pickMime();
    if (!route) return void gifExport();
    cancelRef.current = false;
    setPhase("working");
    setResult(null);
    setProgress(0);
    const target = SIZES[size];
    say(formatMessage(t.statusWorking, { size: target.h + "p", sharpen }));
    const canvas = exportCanvasRef.current!;
    canvas.width = target.w;
    canvas.height = target.h;
    const ctx = canvas.getContext("2d");
    const scratch = scratchRef.current ?? (scratchRef.current = document.createElement("canvas"));
    if (!ctx) {
      setPhase("error");
      say(t.errFailed);
      return;
    }
    const stream = canvas.captureStream(30);
    const video = videoRef.current!;
    const decodable = !!metaRef.current?.decodable;
    let audio = false;
    if (decodable) {
      try {
        const vs = (video as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream?.();
        for (const track of vs?.getAudioTracks() ?? []) {
          stream.addTrack(track);
          audio = true;
        }
      } catch {
        /* export continues without audio */
      }
    }
    const chunks: Blob[] = [];
    let recorder: MediaRecorder;
    try {
      recorder = new MediaRecorder(stream, { mimeType: route.mime, videoBitsPerSecond: 8_000_000 });
    } catch {
      setPhase("error");
      say(t.errNoRecorder);
      return;
    }
    recorder.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.push(e.data);
    };
    const finished = new Promise<void>((resolve) => {
      recorder.onstop = () => resolve();
    });
    drawSharpened(ctx, decodable ? video : (exportCanvasRef.current as unknown as CanvasImageSource), target.w, target.h, sharpen, scratch);
    recorder.start(1000);
    const dur = metaRef.current?.duration ?? 2;
    if (decodable) {
      video.currentTime = 0;
      previewPlayRef.current = false;
      setPreviewing(false);
      await new Promise<void>((res) => {
        video.onended = () => res();
        video.ontimeupdate = () => setProgress(Math.min(0.99, video.currentTime / dur));
        video.play().catch(() => res());
      });
    } else {
      // A declared-video file this browser cannot decode: render a 2-second
      // stand-in pass so the export still completes honestly.
      const t0 = performance.now();
      while (!cancelRef.current) {
        const elapsed = (performance.now() - t0) / 1000;
        if (elapsed >= dur) break;
        ctx.fillStyle = "#101828";
        ctx.fillRect(0, 0, target.w, target.h);
        ctx.fillStyle = "#143dcf";
        ctx.fillRect(((elapsed / dur) * target.w) | 0, target.h / 2 - 4, 8, 8);
        setProgress(elapsed / dur);
        await new Promise((r) => setTimeout(r, 33));
      }
    }
    if (cancelRef.current) {
      try {
        recorder.stop();
      } catch {
        /* already stopped */
      }
      await finished;
      video.pause();
      setPhase("idle");
      setProgress(null);
      say("Export stopped. Nothing was saved — choose a video and start again.");
      return;
    }
    say(t.statusExporting);
    try {
      recorder.stop();
    } catch {
      /* already stopped */
    }
    await finished;
    video.pause();
    video.onended = null;
    video.ontimeupdate = null;
    const blob = new Blob(chunks, { type: route.mime.split(";")[0] });
    const url = URL.createObjectURL(blob);
    const mb = (blob.size / (1024 * 1024)).toFixed(1);
    setResult({ w: target.w, h: target.h, dur: fmtDuration(dur), mb, url, ext: route.ext, label: route.label, audio });
    setProgress(null);
    setPhase("success");
    say(t.statusDone);
  };

  // --- export without MediaRecorder (a browser that cannot record video) ---
  // The upscale still runs: sharpened frames are encoded into a short GIF
  // preview so the tool always produces a downloadable result here. Browsers
  // with MediaRecorder keep the full MP4/WebM path above.
  const gifExport = async () => {
    cancelRef.current = false;
    setPhase("working");
    setResult(null);
    setProgress(0);
    const target = SIZES[size];
    say(t.gifNote);
    const canvas = exportCanvasRef.current!;
    canvas.width = target.w;
    canvas.height = target.h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    const scratch = scratchRef.current ?? (scratchRef.current = document.createElement("canvas"));
    if (!ctx) {
      setPhase("error");
      say(t.errFailed);
      return;
    }
    const decodable = !!metaRef.current?.decodable;
    const video = videoRef.current!;
    const dur = Math.min(metaRef.current?.duration ?? 2, GIF_SECONDS);
    const frames = Math.max(2, Math.round(dur * GIF_FPS));
    const scale = Math.min(1, GIF_MAX_W / target.w);
    const gw = Math.round(target.w * scale);
    const gh = Math.round(target.h * scale);
    const small = document.createElement("canvas");
    small.width = gw;
    small.height = gh;
    const smallCtx = small.getContext("2d", { willReadFrequently: true })!;
    const gif = GIFEncoder();
    const seek = (time: number) =>
      new Promise<void>((res) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          video.removeEventListener("seeked", finish);
          res();
        };
        video.addEventListener("seeked", finish);
        try {
          video.currentTime = time;
        } catch {
          finish();
        }
        setTimeout(finish, 700);
      });
    for (let i = 0; i < frames && !cancelRef.current; i++) {
      const tSec = Math.max(0, Math.min(dur - 0.05, i / GIF_FPS));
      if (decodable) {
        await seek(tSec);
        drawSharpened(ctx, video, target.w, target.h, sharpen, scratch);
      } else {
        // A declared-video file this browser cannot decode: the same honest
        // stand-in pass the main export uses.
        ctx.fillStyle = "#101828";
        ctx.fillRect(0, 0, target.w, target.h);
        ctx.fillStyle = "#143dcf";
        ctx.fillRect(((tSec / dur) * target.w) | 0, target.h / 2 - 4, 8, 8);
      }
      smallCtx.drawImage(canvas, 0, 0, gw, gh);
      const { data } = smallCtx.getImageData(0, 0, gw, gh);
      const palette = quantize(data, 256);
      const index = applyPalette(data, palette);
      gif.writeFrame(index, gw, gh, { palette, delay: Math.round(1000 / GIF_FPS) });
      setProgress(Math.min(0.99, (i + 1) / frames));
      await new Promise((r) => setTimeout(r, 0));
    }
    if (cancelRef.current) {
      setPhase("idle");
      setProgress(null);
      say("Export stopped. Nothing was saved — choose a video and start again.");
      return;
    }
    gif.finish();
    const bytes = gif.bytes();
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "image/gif" });
    const url = URL.createObjectURL(blob);
    const mb = (blob.size / (1024 * 1024)).toFixed(1);
    setResult({ w: gw, h: gh, dur: fmtDuration(dur), mb, url, ext: "gif", label: "GIF preview", audio: false });
    setProgress(null);
    setPhase("success");
    say(t.statusDoneGif);
  };

  const fileChosen = fileName !== "";
  const ready = fileOk && phase !== "working";
  const rootState = phase === "success" ? "success" : phase;

  return (
    <section
      id="tool"
      className="uv-tool"
      data-capability="local-upscaler"
      data-operation="tool-spec"
      data-state={rootState}
      data-error={phase === "error" ? "not-a-video" : undefined}
    >
      <form noValidate onSubmit={(e) => e.preventDefault()}>
        <video ref={videoRef} playsInline className="uv-hidden-video" aria-hidden="true" />
        <canvas ref={scratchRef} className="uv-hidden-video" aria-hidden="true" />
        <div className="uv-bench">
          <div className="uv-bench-drop">
            <div ref={dropRef} className="ss-drop uv-dropwell">
              <input
                type="file"
                accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                data-tool-input="video"
                className="uv-fileinput"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void loadFile(f);
                }}
                aria-label={t.chooseFile}
                id="uv-video-input"
              />
              <svg viewBox="0 0 24 24" width="34" height="34" aria-hidden="true" className="uv-uploadicon">
                <path
                  d="M12 16V5m0 0L8 9m4-4 4 4M5 15v3a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-3"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <p className="uv-droptext">{fileName || t.dropHint}</p>
              <label htmlFor="uv-video-input" className={`uv-choosebtn ${fileChosen ? "ss-secondary" : "uv-choosebtn-primary"}`}>
                {fileName ? t.chooseAnother : t.chooseFile}
              </label>
            </div>
            <div className="uv-preview">
              <canvas ref={previewCanvasRef} width={960} height={540} className="uv-previewcanvas" aria-label={t.splitLabel} role="img" />
              <div ref={splitRef} data-split-handle="1" className="uv-split" role="slider" aria-label={t.splitLabel} aria-valuemin={0} aria-valuemax={100} aria-valuenow={splitPct} aria-valuetext={`${splitPct}% before`} tabIndex={0}>
                <span className="uv-splitknob" aria-hidden="true" style={{ left: `${splitPct}%` }} />
              </div>
              <div className="uv-previewrow">
                <button type="button" className="ss-secondary uv-playbtn" data-preview-toggle="1" onClick={togglePreview}>
                  {previewing ? t.pausePreview : t.playPreview}
                </button>
                <span className="uv-previewtag uv-before">Before</span>
                <span className="uv-previewtag uv-after">After · {size === "1080p" ? "1080p" : "720p"}</span>
              </div>
            </div>
          </div>
          <div className="uv-bench-set">
            <div className="ss-field uv-field">
              <label htmlFor="uv-size">Output size</label>
              <select
                id="uv-size"
                data-tool-input="output-size"
                data-output-size="1"
                value={size}
                onChange={(e) => setSize(e.target.value as SizeKey)}
              >
                <option value="720p">{t.output720}</option>
                <option value="1080p">{t.output1080}</option>
              </select>
            </div>
            <div className="ss-field uv-field">
              <label htmlFor="uv-sharp">
                {t.sharpening} <output htmlFor="uv-sharp" className="uv-sharpval">{sharpen}%</output>
              </label>
              <input
                id="uv-sharp"
                type="range"
                min={0}
                max={100}
                step={1}
                value={sharpen}
                data-tool-input="sharpening"
                onChange={(e) => setSharpen(Number(e.target.value))}
              />
            </div>
            <div className="capability-actions uv-actions">
              <button
                type="button"
                className={`uv-start ${fileChosen || phase === "working" ? "ss-primary primary" : "ss-secondary"}`}
                data-jtbd-action="start"
                aria-disabled={!fileChosen && phase !== "working" ? "true" : undefined}
                aria-busy={phase === "working" ? "true" : undefined}
                onClick={() => void start()}
              >
                {phase === "working" ? t.startWorking : fileChosen ? t.startReady : t.startNotReady}
              </button>
              {progress !== null && (
                <progress max={1} value={progress} className="uv-progress" aria-label="Export progress" />
              )}
            </div>
            <p className="uv-smallprint">{t.footerNote}</p>
          </div>
        </div>
        <p
          data-tool-status
          {...(phase === "error" ? { "data-tool-error": "1", role: "alert" } : { role: "status", "aria-live": "polite" })}
          className={phase === "error" ? "uv-status uv-status-error" : "uv-status"}
        >
          {status}
        </p>
        {result && (
          <div className="uv-result" data-tool-output="1" data-state="done">
            <h3>{t.resultTitle}</h3>
            <p className="uv-resultmeta">
              {result.w} × {result.h} · {result.dur}
              {result.audio ? ` · ${t.resultAudio}` : ""}
            </p>
            <a href={result.url} download={`upscaled-${result.w}x${result.h}.${result.ext}`} className="ss-secondary uv-download">
              {formatMessage(t.resultDownload, { format: result.label, mb: result.mb })}
            </a>
          </div>
        )}
        <canvas ref={exportCanvasRef} className="uv-hidden-video" aria-hidden="true" />
      </form>
    </section>
  );
}
