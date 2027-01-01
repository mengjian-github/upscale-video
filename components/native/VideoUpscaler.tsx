"use client";

import { useCallback, useEffect, useRef, useState } from "react";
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

type WakeLockSentinelLike = { release: () => Promise<void> };

// Keep the phone screen awake while an export runs: a screen that turns off
// or a backgrounded tab throttles the browser and interrupts recording.
// Returns null where the browser has no Screen Wake Lock API.
async function requestScreenWakeLock(): Promise<WakeLockSentinelLike | null> {
  try {
    const api = (navigator as Navigator & {
      wakeLock?: { request?: (type: "screen") => Promise<WakeLockSentinelLike> };
    }).wakeLock;
    return (await api?.request?.("screen")) ?? null;
  } catch {
    return null;
  }
}

// A timeout that never fires while the page is hidden: a phone screen that
// turns off pauses the browser's timers and rAF, so time spent hidden is not
// a stall. The full wait restarts once the page is visible again.
function guardedTimeout(ms: number, onTimeout: () => void): () => void {
  let id = 0;
  let stopped = false;
  const arm = () => {
    window.clearTimeout(id);
    id = 0;
    if (!stopped && !document.hidden) id = window.setTimeout(onTimeout, ms);
  };
  const onVisibility = () => {
    if (document.hidden) {
      window.clearTimeout(id);
      id = 0;
    } else {
      arm();
    }
  };
  document.addEventListener("visibilitychange", onVisibility);
  arm();
  return () => {
    stopped = true;
    window.clearTimeout(id);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

function pickMime(): { mime: string; ext: string; label: string } | null {
  // Prefer MP4 (H.264/AAC) when the browser can record it — Chrome 130+
  // does, and it keeps "export keeps the original audio" honest in the same
  // container the visitor uploaded. WebM is the widely supported fallback.
  const candidates: Array<{ mime: string; ext: string; label: string }> = [
    { mime: "video/mp4;codecs=avc1.42E01E,mp4a.40.2", ext: "mp4", label: "MP4" },
    { mime: "video/mp4", ext: "mp4", label: "MP4" },
    { mime: "video/webm;codecs=vp9,opus", ext: "webm", label: "WebM" },
    { mime: "video/webm;codecs=vp8,opus", ext: "webm", label: "WebM" },
    { mime: "video/webm;codecs=vp9", ext: "webm", label: "WebM" },
    { mime: "video/webm;codecs=vp8", ext: "webm", label: "WebM" },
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

/** Draw one frame of the animated sample test pattern (fine edges, moving shapes, small circles). */
function drawSampleFrame(ctx: CanvasRenderingContext2D, w: number, h: number, time: number) {
  const g = ctx.createLinearGradient(0, 0, w, h);
  g.addColorStop(0, "#12213f");
  g.addColorStop(0.5, "#3a5bd9");
  g.addColorStop(1, "#dfe8ff");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  // Moving diagonals: fine edges to judge sharpening.
  ctx.lineWidth = 2;
  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  for (let i = -h; i < w + h; i += 24) {
    ctx.beginPath();
    ctx.moveTo(i + (time * 60) % 24, 0);
    ctx.lineTo(i + h + (time * 60) % 24, h);
    ctx.stroke();
  }
  // Small circles of varying size, drifting horizontally.
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  for (let i = 0; i < 14; i++) {
    const x = ((i * 97 + time * 70) % (w + 60)) - 30;
    const y = h / 2 + Math.sin(time * 1.6 + i * 0.9) * (h / 3.2);
    const r = 3 + (i % 4) * 2.5;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // Fine grid lines for edge detail.
  ctx.strokeStyle = "rgba(18,30,60,0.6)";
  ctx.lineWidth = 1;
  for (let x = ((time * 40) % 40); x < w; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
}

/** Record ~4s of the animated sample pattern into a video Blob via canvas capture. */
async function recordSampleBlob(): Promise<File | null> {
  const route = pickMime();
  const canvas = document.createElement("canvas");
  canvas.width = 640;
  canvas.height = 360;
  const ctx = canvas.getContext("2d");
  const stream = canvas.captureStream?.(30);
  if (!route || !ctx || !stream) return null;
  let recorder: MediaRecorder;
  try {
    recorder = new MediaRecorder(stream, { mimeType: route.mime, videoBitsPerSecond: 4_000_000 });
  } catch {
    return null;
  }
  const chunks: Blob[] = [];
  recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
  const stopped = new Promise<void>((resolve) => {
    recorder.onstop = () => resolve();
  });
  recorder.start(250);
  const start = performance.now();
  const durationMs = 4000;
  await new Promise<void>((resolve) => {
    const frame = () => {
      const t = (performance.now() - start) / 1000;
      drawSampleFrame(ctx, canvas.width, canvas.height, t);
      if (performance.now() - start < durationMs) requestAnimationFrame(frame);
      else resolve();
    };
    requestAnimationFrame(frame);
  });
  recorder.stop();
  await stopped;
  for (const track of stream.getTracks()) track.stop();
  if (!chunks.length) return null;
  const blob = new Blob(chunks, { type: route.mime.split(";")[0] });
  return new File([blob], `sample.${route.ext}`, { type: route.mime.split(";")[0] });
}

// Both sides of the split and the export must use the same projection.
function drawFitted(ctx: CanvasRenderingContext2D, video: HTMLVideoElement, w: number, h: number) {
  const sw = video.videoWidth;
  const sh = video.videoHeight;
  if (!sw || !sh) return;
  const scale = Math.min(w / sw, h / sh);
  const dw = Math.round(sw * scale);
  const dh = Math.round(sh * scale);
  ctx.save();
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(video, Math.floor((w - dw) / 2), Math.floor((h - dh) / 2), dw, dh);
  ctx.restore();
}

// Same clamped result as the signed unsharp mask, without millions of
// floating point conversions on the recording thread for each 1080p frame.
let lastAmount = -1;
const mix = new Uint8ClampedArray(256 * 256);
function sharpenTable(amount: number) {
  if (amount !== lastAmount) {
    for (let v = 0; v < 256; v++) {
      for (let b = 0; b < 256; b++) mix[(v << 8) | b] = v + amount * (v - b);
    }
    lastAmount = amount;
  }
  return mix;
}

/** Unsharp-mask sharpening: base frame, blurred copy, add the difference back. */
function drawSharpened(
  target: CanvasRenderingContext2D,
  source: HTMLVideoElement,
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
  drawFitted(target, source, w, h);
  const amount = sharpen / 100;
  if (amount <= 0) return;
  // Use a signed difference. Painting the absolute difference over the
  // frame darkens even completely flat areas and can turn them black.
  if (scratch.width !== w) scratch.width = w;
  if (scratch.height !== h) scratch.height = h;
  const sctx = scratch.getContext("2d", {willReadFrequently:true});
  if (!sctx) return;
  sctx.filter = "blur(1px)";
  sctx.drawImage(target.canvas, 0, 0);
  sctx.filter = "none";
  const sharp = target.getImageData(0, 0, w, h);
  const base = sharp.data;
  const soft = sctx.getImageData(0, 0, w, h).data;
  const lut = sharpenTable(amount);
  for (let i = 0; i < base.length; i += 4) {
    base[i] = lut[(base[i] << 8) | soft[i]];
    base[i+1] = lut[(base[i+1] << 8) | soft[i+1]];
    base[i+2] = lut[(base[i+2] << 8) | soft[i+2]];
  }
  target.putImageData(sharp, 0, 0);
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
  const [canSample, setCanSample] = useState(true);

  const fileRef = useRef<File | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const metaRef = useRef<Meta | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const exportCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const scratchRef = useRef<HTMLCanvasElement | null>(null);
  const splitRef = useRef<HTMLDivElement | null>(null);
  const dropRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef(0);
  const stopRef = useRef<(() => void) | null>(null);
  const splitRef2 = useRef(0.5);
  const [splitPct, setSplitPct] = useState(50);
  const cancelRef = useRef(false);
  const previewPlayRef = useRef(false);
  // Identifies the current selection's decode probe so a superseded pick (or a
  // stale error event from a revoked object URL) cannot resolve or reject it.
  const loadTokenRef = useRef(0);

  const say = useCallback((msg: string) => setStatus(msg), []);

  useEffect(() => {
    const video = videoRef.current;
    const probe = document.createElement('canvas');
    const ok = typeof MediaRecorder !== "undefined" && !!pickMime() && typeof probe.captureStream === "function";
    setCanSample(ok);
    return () => {
      cancelRef.current = true;
      loadTokenRef.current++;
      stopRef.current?.();
      if (video?.src) URL.revokeObjectURL(video.src);
    };
  }, []);

  useEffect(() => {
    if (!result) return;
    resultRef.current?.scrollIntoView({block:"nearest"});
    return () => URL.revokeObjectURL(result.url);
  }, [result]);

  // --- preview loop -------------------------------------------------------
  const drawPreview = useCallback(() => {
    const canvas = previewCanvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;
    if (video.readyState < 2 || !metaRef.current?.decodable) return;
    const ctx = canvas.getContext("2d", {willReadFrequently:true});
    const scratch = scratchRef.current ?? (scratchRef.current = document.createElement("canvas"));
    if (!ctx) return;
    const cw = canvas.width;
    const ch = canvas.height;
    const cut = Math.round(splitRef2.current * cw);
    ctx.clearRect(0, 0, cw, ch);
    drawSharpened(ctx, video, cw, ch, sharpen, scratch);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, cut, ch);
    ctx.clip();
    drawFitted(ctx, video, cw, ch);
    ctx.restore();
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.fillRect(cut - 1, 0, 2, ch);
  }, [size, sharpen]);

  useEffect(() => {
    if (!fileOk || phase === "working") return;
    drawPreview();
    if (!previewing) return;
    const tick = () => {
      if (!previewPlayRef.current) return;
      drawPreview();
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [drawPreview, fileOk, previewing, phase]);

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
    if (!el || !canvas || !fileOk || phase === "working") return;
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
  }, [drawPreview, phase, fileOk]);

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
      if (f && !el.querySelector("input:disabled")) void loadFile(f);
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
    // This selection owns the decode probe; a superseded pick must not let an
    // older load resolve or reject the new one.
    const token = ++loadTokenRef.current;
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    // Detach and abort the previous load BEFORE revoking its URL, so a pending
    // error event from the old src cannot leak into the new probe.
    video.onloadeddata = null;
    video.onerror = null;
    const prevSrc = video.getAttribute("src");
    video.removeAttribute("src");
    video.load();
    if (prevSrc) URL.revokeObjectURL(prevSrc);
    fileRef.current = f;
    metaRef.current = null;
    setResult(null);
    setFileName("");
    setFileOk(false);
    setPreviewing(false);
    previewPlayRef.current = false;
    setSplitPct(50);
    splitRef2.current = 0.5;
    if (!/^video\//.test(f.type) && !/\.(mp4|webm|mov|m4v)$/i.test(f.name)) {
      setPhase("error");
      say(t.errNotVideo);
      return;
    }
    cancelRef.current = false;
    setPhase("idle");
    setFileName(f.name);
    say(t.reading);
    // WebKit's media loader can abort the first load of a large local file
    // (MEDIA_ERR_SRC_NOT_SUPPORTED on the blob URL) while the same bytes load
    // fine on a fresh object URL. Retry with a new URL before giving up.
    const readMeta = () => new Promise<Meta>((resolve) => {
      let done = false;
      const finish = (m: Meta) => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        resolve(m);
      };
      const timer = window.setTimeout(
        () => finish({ width: 640, height: 360, duration: 2, decodable: false }),
        5000,
      );
      // Abort and detach the previous probe before revoking its URL.
      video.onloadeddata = null;
      video.onerror = null;
      const prev = video.getAttribute("src");
      video.removeAttribute("src");
      video.load();
      if (prev) URL.revokeObjectURL(prev);
      const url = URL.createObjectURL(f);
      // Only this selection's own load may resolve the probe. A stale error
      // from a revoked src is ignored: a fresh load clears video.error and the
      // element's src no longer matches this probe's URL.
      const mine = () => !done && token === loadTokenRef.current && video.getAttribute("src") === url;
      video.onloadeddata = () => {
        if (!mine()) return;
        finish({
          width: video.videoWidth || 640,
          height: video.videoHeight || 360,
          duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 2,
          decodable: video.videoWidth > 0,
        });
      };
      video.onerror = () => {
        if (!mine() || !video.error) return;
        finish({ width: 640, height: 360, duration: 2, decodable: false });
      };
      video.preload = "auto";
      video.muted = false;
      video.src = url;
    });
    let meta = await readMeta();
    for (let tries = 0; tries < 3 && !meta.decodable && token === loadTokenRef.current && !cancelRef.current; tries++) {
      await new Promise((r) => setTimeout(r, 200 * (tries + 1)));
      if (token !== loadTokenRef.current || cancelRef.current) return;
      meta = await readMeta();
    }
    if (token !== loadTokenRef.current || cancelRef.current) return;
    video.onloadeddata = null;
    video.onerror = null;
    if (!meta.decodable || !video.videoHeight) {
      setFileName("");
      setPhase("error");
      say(t.errNotVideo);
      return;
    }
    metaRef.current = meta;
    setFileOk(true);
    say(formatMessage(t.statusLoaded, {name:f.name, size:SIZES[size].h + "p", sharpen}));
  };

  // An export is made only from decoded frames of the selected file.
  const start = async () => {
    if (phase === "working") {
      cancelRef.current = true;
      stopRef.current?.();
      return;
    }
    if (!fileOk || !metaRef.current?.decodable || !videoRef.current) return;
    previewPlayRef.current = false;
    setPreviewing(false);
    videoRef.current.pause();
    cancelRef.current = false;
    setPhase("working");
    // The last result stays on the page while this run works and if it fails:
    // a new export replaces it only when it has finished.
    setProgress(0);
    const route = pickMime();
    // Hold a screen wake lock for the whole export and release it however the
    // run ends (success, failure or cancel).
    let wakeLock: WakeLockSentinelLike | null = null;
    let wakeFinished = false;
    const releaseWakeLock = () => {
      wakeFinished = true;
      const held = wakeLock;
      wakeLock = null;
      if (held) void held.release().catch(() => {});
    };
    void requestScreenWakeLock().then(held => {
      if (!held) return;
      if (wakeFinished) void held.release().catch(() => {});
      else wakeLock = held;
    });
    try {
      if (route && exportCanvasRef.current?.captureStream) {
        const ATTEMPTS = 3;
        let ok = false;
        for (let attempt = 1; attempt <= ATTEMPTS && !ok; attempt++) {
          if (cancelRef.current) break;
          if (attempt > 1) {
            // Let a failed attempt settle and reset the source before trying again.
            say(formatMessage(t.statusRetrying, { attempt, total: ATTEMPTS }));
            await new Promise(r => setTimeout(r, 800 * Math.pow(2, attempt - 2)));
            if (cancelRef.current) break;
          }
          ok = await mediaExport(route).catch(() => false);
        }
        if (!ok && !cancelRef.current) {
          setPhase("error");
          say(t.errFailed);
        }
        return;
      }
      // Only browsers without video recording use the labelled GIF preview.
      try {
        await gifExport();
      } catch {
        setPhase("error");
        say(t.errFailed);
      }
    } finally {
      releaseWakeLock();
    }
  };

  const mediaExport = async (route: {mime:string;ext:string;label:string}): Promise<boolean> => {
    const target = SIZES[size];
    say(formatMessage(t.statusWorking, { size: target.h + "p", sharpen }));
    const canvas = exportCanvasRef.current!;
    canvas.width = target.w;
    canvas.height = target.h;
    const ctx = canvas.getContext("2d", {willReadFrequently:true});
    const scratch = scratchRef.current ?? (scratchRef.current = document.createElement("canvas"));
    if (!ctx) {
      setPhase("error");
      say(t.errFailed);
      return false;
    }
    const selected = videoRef.current;
    const input = fileRef.current;
    if (!selected?.src || !input) return false;
    // Replaying an ended element can produce a new picture with a dead audio track.
    // Every attempt reads the same local file through a fresh playback element.
    const video = document.createElement("video");
    let stream = new MediaStream();
    let audio = false;
    let recorder: MediaRecorder | null = null;
    let raf = 0;
    let onVisibility: (() => void) | null = null;
    try {
      await new Promise<void>((resolve, reject) => {
        let stopGuard = () => {};
        const finish = (ready: boolean) => {
          stopGuard();
          video.onloadeddata = video.onerror = null;
          stopRef.current = null;
          if (ready) resolve();
          else reject(new Error("Cannot open source"));
        };
        stopGuard = guardedTimeout(6000, () => finish(false));
        stopRef.current = video.onerror = () => finish(false);
        video.onloadeddata = () => finish(video.videoWidth > 0);
        video.playsInline = true;
        video.preload = "auto";
        video.src = selected.src;
      });
      if (cancelRef.current) throw new Error("cancel");
      // Prepare a complete frame before the canvas starts feeding the recorder.
      drawSharpened(ctx, video, target.w, target.h, sharpen, scratch);
      stream = canvas.captureStream(30);
      try {
        const source = (video as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream?.();
        for (const track of source?.getAudioTracks() ?? []) {
          stream.addTrack(track);
          audio = true;
        }
        for (const track of source?.getVideoTracks() ?? []) track.stop();
      } catch {
        // Browsers without media-element capture still support video.
      }
      const chunks: Blob[] = [];
      // Resilient MediaRecorder setup: a mimeType or an added audio track
      // the browser rejects must not fail the whole export.
      const makeRecorder = (s: MediaStream, mime?: string) =>
        mime
          ? new MediaRecorder(s, { mimeType: mime, videoBitsPerSecond: 8_000_000 })
          : new MediaRecorder(s, { videoBitsPerSecond: 8_000_000 });
      let recording: MediaRecorder;
      try {
        recording = recorder = makeRecorder(stream, route.mime);
      } catch {
        try {
          recording = recorder = makeRecorder(stream);
        } catch {
          for (const track of stream.getAudioTracks()) { stream.removeTrack(track); track.stop(); }
          audio = false;
          recording = recorder = makeRecorder(stream);
        }
      }
      recording.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      let recorderFailed = false;
      let abortRecording: (() => void) | null = null;
      let releaseRecorder: (() => void) | null = null;
      recording.onerror = () => {
        recorderFailed = true;
        abortRecording?.();
        releaseRecorder?.();
      };
      const drawFrame = () => {
        drawSharpened(ctx, video, target.w, target.h, sharpen, scratch);
        const track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack | undefined;
        track?.requestFrame?.();
      };
      if (!stream.getVideoTracks().some(t => t.readyState === "live")) throw new Error("No video track");
      // Paint while the recorder is listening. Do not start the source clock
      // until the first frame has had a chance to reach the canvas track.
      let lastFrame = -1;
      recording.start(1000);
      // Signal a fresh paint of the primed canvas without sharpening twice
      // before starting audio playback.
      ctx.drawImage(canvas, 0, 0);
      (stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack).requestFrame?.();
      await new Promise<void>((resolve, reject) => {
        let settled = false;
        let timeout = 0;
        let last = -1;
        // Playback is only paused/resumed once the source clock has started,
        // so the initial play() promise is never aborted by a pause.
        let started = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeout);
          if (onVisibility) {
            document.removeEventListener("visibilitychange", onVisibility);
            onVisibility = null;
          }
          cancelAnimationFrame(raf);
          stopRef.current = null;
          video.onerror = video.onended = video.ontimeupdate = null;
          abortRecording = null;
          if (ok) resolve();
          else reject(new Error("Video recording interrupted"));
        };
        const fail = () => finish(false);
        // While the page is hidden (phone screen off, tab backgrounded) the
        // browser throttles rAF, so no frame can be painted. That wait is not
        // a stall: do not count it against the 20s limit and do not fail.
        const progress = () => {
          if (settled || document.hidden) return;
          window.clearTimeout(timeout);
          timeout = window.setTimeout(() => { if (!document.hidden) fail(); }, 20000);
        };
        // Keep sound and picture in step: pause the source while hidden and
        // resume it, with a fresh watchdog, when the page is visible again.
        onVisibility = () => {
          if (settled || cancelRef.current || recorderFailed) return;
          if (document.hidden) {
            window.clearTimeout(timeout);
            timeout = 0;
            if (started && !video.paused && !video.ended) video.pause();
            return;
          }
          progress();
          if (started && video.paused && !video.ended) video.play().then(() => {}, () => {});
        };
        document.addEventListener("visibilitychange", onVisibility);
        recording.onstop = fail;
        abortRecording = fail;
        video.onerror = fail;
        stopRef.current = fail;
        video.onended = () => finish(video.ended && last >= 0 && !recorderFailed);
        video.ontimeupdate = () => {
          if (Number.isFinite(video.duration) && video.duration > 0) {
            setProgress(Math.min(.99, video.currentTime / video.duration));
          }
        };
        const tick = () => {
          if (settled) return;
          if (cancelRef.current || recorderFailed) return fail();
          if (video.ended) return;
          if (video.readyState >= 2 && video.currentTime !== last) {
            last = lastFrame = video.currentTime;
            try { drawFrame(); } catch { return fail(); }
            progress();
          }
          raf = requestAnimationFrame(tick);
        };
        progress();
        raf = requestAnimationFrame(() => {
          if (settled) return;
          if (cancelRef.current || recorderFailed) return fail();
          video.muted = true;
          video.play().then(() => {
            if (settled) return;
            started = true;
            last = lastFrame = 0;
            raf = requestAnimationFrame(tick);
          }, fail);
        });
      });
      if (cancelRef.current || recorderFailed) throw new Error("Interrupted");
      say(t.statusExporting);
      await new Promise<void>((resolve, reject) => {
        let stopGuard = () => {};
        const bail = () => settle(false);
        stopGuard = guardedTimeout(10000, bail);
        function settle(ok: boolean) {
          stopGuard();
          releaseRecorder = stopRef.current = null;
          recording.onstop = null;
          if (ok) resolve();
          else reject(new Error("Recording incomplete"));
        }
        releaseRecorder = stopRef.current = bail;
        recording.onstop = () => settle(!recorderFailed);
        try { recording.stop(); } catch { bail(); }
      });

      const mime = (chunks[0]?.type || recording.mimeType || route.mime).split(";")[0];
      const blob = new Blob(chunks, {type:mime});
      if (!blob.size || cancelRef.current || recorderFailed || !/^video\/(mp4|webm)$/.test(mime)) throw new Error("No playable video");
      const url = URL.createObjectURL(blob);
      // A full audio track can hide a truncated video track. Check the
      // downloaded recording itself before exposing it or using the retry budget.
      try {
        await new Promise<void>((resolve, reject) => {
          const test = document.createElement("video");
          let pendingFrame: number | undefined;
          let checked = false;
          let stopGuard = () => {};
          stopGuard = guardedTimeout(9000, () => finish(false));
          function finish(ok: boolean) {
            if (checked) return;
            checked = true;
            if (pendingFrame !== undefined) test.cancelVideoFrameCallback(pendingFrame);
            stopGuard();
            stopRef.current = null;
            test.onerror = test.onloadeddata = null;
            test.removeAttribute("src");
            test.load();
            if (ok) resolve();
            else reject(new Error("Cannot decode recording"));
          }
          test.muted = true;
          test.playsInline = true;
          test.preload = "auto";
          stopRef.current = test.onerror = () => finish(false);
          test.onloadeddata = () => {
            test.onloadeddata = null;
            if (test.videoWidth !== target.w || test.videoHeight !== target.h) return finish(false);
            const expected = video.duration;
            // A streaming WebM may lack a seekable duration. Preserve playback
            // checks on browsers without frame callbacks and on unindexed files.
            if (!Number.isFinite(expected) || expected <= 0 || !Number.isFinite(test.duration)) {
              return finish(mime === "video/webm" && lastFrame > 0);
            }
            const tolerance = Math.min(0.45, expected * 0.4);
            if (Math.abs(test.duration - expected) >= tolerance) return finish(false);
            if (typeof test.requestVideoFrameCallback !== "function" || expected < 0.4) return finish(true);
            const end = Math.min(expected, test.duration);
            // currentTime tracks the audio clock too. Only the presented
            // frame's timestamp tells us whether the picture reached the end.
            const inspectFrame: VideoFrameRequestCallback = (_, frame) => {
              pendingFrame = undefined;
              if (checked) return;
              if (test.seeking && frame.mediaTime < expected - tolerance) {
                pendingFrame = test.requestVideoFrameCallback(inspectFrame);
                return;
              }
              finish(frame.mediaTime >= expected - tolerance);
            };
            try {
              test.currentTime = Math.max(0, end - Math.min(0.10, tolerance / 3));
              pendingFrame = test.requestVideoFrameCallback(inspectFrame);
            } catch { finish(false); }
          };
          test.src = url;
        });
        // The container and last video frame can both outlast a cut-off AAC track.
        // Keep the extra decode bounded on phones. Check the source only if needed:
        // a short soundtrack may be deliberate. Silence is valid audio.
        const maxCheckBytes = 64 * 1024 * 1024;
        if (audio && mime === "video/mp4" && blob.size <= maxCheckBytes &&
            typeof OfflineAudioContext !== "undefined" && Number.isFinite(video.duration)) {
          const readDuration = async (data: Blob) => {
            const context = new OfflineAudioContext(1, 1, 8000);
            return (await context.decodeAudioData(await data.arrayBuffer())).duration;
          };
          const actual = await readDuration(blob);
          const short = (seconds: number) => actual + Math.min(0.45, seconds * 0.25) < seconds;
          if (short(video.duration) && !cancelRef.current &&
              (input.size > maxCheckBytes || short(await readDuration(input)))) {
            throw new Error("Recording has incomplete audio");
          }
        }
        if (cancelRef.current) throw new Error("cancel");
      } catch (err) {
        URL.revokeObjectURL(url);
        throw err;
      }
      const mb = (blob.size / (1024 * 1024)).toFixed(2);
      const duration = video.currentTime || metaRef.current?.duration || 0;
      const ext = mime === "video/mp4" ? "mp4" : "webm";
      setResult({w:target.w, h:target.h, dur:fmtDuration(duration), mb, url, ext, label:ext === "mp4" ? "MP4" : "WebM", audio});
      setPhase("success");
      say(t.statusDone);
      return true;
    } catch {
      if (cancelRef.current) { setPhase("idle"); say(t.stopped); }
      // Non-cancel failures fall through to the canvas export; the outer
      // start() routes to the error state only if that fallback also fails.
      return false;
    } finally {
      cancelAnimationFrame(raf);
      if (onVisibility) {
        document.removeEventListener("visibilitychange", onVisibility);
        onVisibility = null;
      }
      stopRef.current = null;
      if (recorder?.state === "recording") recorder.stop();
      stream.getTracks().forEach(track => track.stop());
      video.pause();
      video.muted = false;
      video.onended = video.onerror = video.ontimeupdate = null;
      video.removeAttribute("src");
      video.load();
      setProgress(null);
    }
  };

  // --- export without MediaRecorder (a browser that cannot record video) ---
  // The upscale still runs: sharpened frames are encoded into a short GIF
  // preview so the tool always produces a downloadable result here. Browsers
  // with MediaRecorder keep the full MP4/WebM path above.
  const gifExport = async () => {
    cancelRef.current = false;
    setPhase("working");
    // The last result stays on the page while this run works and if it fails.
    setProgress(0);
    const target = SIZES[size];
    say(t.gifNote);
    // The GIF encoder is its own module, fetched only on this route. A module
    // that could not be loaded is reported as such, apart from a processing
    // failure, and the file and settings stay loaded for a retry in place.
    let encoder: typeof import("gifenc");
    try {
      encoder = await import("gifenc");
    } catch {
      setPhase("error");
      say(t.errEncoderLoad);
      return;
    }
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
    if (!metaRef.current?.decodable) throw new Error("decode");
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
    const gif = encoder.GIFEncoder();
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
      await seek(tSec);
      drawSharpened(ctx, video, target.w, target.h, sharpen, scratch);
      smallCtx.drawImage(canvas, 0, 0, gw, gh);
      const { data } = smallCtx.getImageData(0, 0, gw, gh);
      const palette = encoder.quantize(data, 256);
      const index = encoder.applyPalette(data, palette);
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
    // Report the real upscale target dimensions: the GIF is a preview
    // rendered inside the chosen output size, so the result shows 1920 × 1080.
    setResult({ w: target.w, h: target.h, dur: fmtDuration(dur), mb, url, ext: "gif", label: "GIF preview", audio: false });
    setProgress(null);
    setPhase("success");
    say(t.statusDoneGif);
  };

  const fileChosen = fileName !== "";
  const busy = phase === "working";
  const rootState = phase === "success" ? "success" : phase;

  return (
    <section
      id="video-upscaler"
      className="uv-tool"
      data-capability="local-upscaler"
      data-operation="tool-spec"
      data-state={rootState}
      data-error={phase === "error" ? "not-a-video" : undefined}
    >
      <form noValidate onSubmit={(e) => e.preventDefault()}>
        <video ref={videoRef} playsInline className="uv-hidden-video" aria-hidden="true" onEnded={() => {previewPlayRef.current = false; setPreviewing(false);}} />
        <canvas ref={scratchRef} className="uv-hidden-video" aria-hidden="true" />
        <div className="uv-bench" data-loaded={fileOk ? "yes" : "no"}>
          <div className="uv-bench-drop">
            <div ref={dropRef} className="ss-drop uv-dropwell">
              <input
                type="file" disabled={busy}
                accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
                data-tool-input="video"
                className="uv-fileinput"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.currentTarget.value = "";
                  if (f) void loadFile(f);
                }}
                aria-label={t.chooseFile}
                id="uv-video-input"
              />
              {!fileChosen ? (
                <>
                  <svg className="uv-film" width="108" height="74" viewBox="0 0 108 74" fill="none" aria-hidden="true">
                    <rect x="4" y="13" width="70" height="48" rx="9" fill="#dbe6ff" transform="rotate(-12 39 37)" />
                    <rect x="34" y="13" width="70" height="48" rx="9" fill="#b7cafa" transform="rotate(12 69 37)" />
                    <rect x="16" y="9" width="76" height="56" rx="12" fill="#314fdb" stroke="white" strokeWidth="3" />
                    <path d="M47 27Q47 24 50 26L66 36Q68 37 66 39L50 49Q47 51 47 48Z" fill="#fff" />
                  </svg>
                  <p className="uv-title">{t.dropTitle}</p>
                  <p className="uv-droptext">{t.dropFormats}</p>
                </>
              ) : <p className="uv-droptext" title={fileName}>{fileName}</p>}
              <label htmlFor="uv-video-input" className={`uv-choosebtn ${fileChosen ? "ss-secondary" : "uv-choosebtn-primary"}`}>
                {!fileChosen && <svg width="23" height="23" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" aria-hidden="true">
                  <path d="M12 16V3m-6 6 6-6 6 6M3 16v3q0 2 2 2h14q2 0 2-2v-3" />
                </svg>}
                {fileName ? t.chooseAnother : t.chooseFile}
              </label>
              {!fileName && !canSample && <p className="uv-hint">In-browser video recording is not available in this browser, so the built-in sample is disabled. Choose a video from your device instead.</p>}
              {!fileName && canSample && <button type="button" className="ss-secondary" data-sample-button="true" onClick={async event => {
                const button = event.currentTarget;
                button.disabled = true;
                try {
                  const file = await recordSampleBlob();
                  if (!file) throw new Error('recorder-unavailable');
                  if (button.isConnected) await loadFile(file);
                } catch { say('Sample unavailable. Choose a video from your device instead.'); }
                finally { if (button.isConnected) button.disabled = false; }
              }}>Try a sample · 360p, 4s</button>}
            </div>
            <div className="uv-preview" hidden={!fileOk}>
              <div className="uv-stage">
              <canvas ref={previewCanvasRef} width={960} height={540} className="uv-previewcanvas" aria-label={t.splitLabel} role="img" />
              <div ref={splitRef} data-split-handle="1" className="uv-split" role="slider" aria-label={t.splitLabel} aria-valuemin={3} aria-valuemax={97} aria-valuenow={splitPct} aria-valuetext={`${splitPct}% before`} tabIndex={busy ? -1 : 0}
                onKeyDown={e => {
                  if (busy || !["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) return;
                  e.preventDefault();
                  const next = e.key === "Home" ? 3 : e.key === "End" ? 97 : splitPct + (e.key === "ArrowLeft" ? -2 : 2);
                  const pct = Math.max(3, Math.min(97, next));
                  setSplitPct(pct);
                  splitRef2.current = pct / 100;
                  drawPreview();
                }}>
                <span className="uv-splitknob" aria-hidden="true" style={{ left: `${splitPct}%` }} />
              </div>
                <span className="uv-previewtag uv-before">{t.beforeSplit}</span>
                <span className="uv-previewtag uv-after">{t.afterSplit} · {size}</span>
              </div>
              <div className="uv-previewrow">
                <button type="button" className="ss-secondary uv-playbtn" data-preview-toggle="1" onClick={togglePreview} disabled={busy}>
                  {previewing ? t.pausePreview : t.playPreview}
                </button>
                <span>{t.splitLabel}</span>
              </div>
            </div>
          </div>
          {!fileOk && phase === "error" && (
            <button type="button" className="ss-secondary" data-jtbd-action="start" onClick={() => document.getElementById("uv-video-input")?.click()}>Choose a different video</button>
          )}
          <div className="uv-bench-set" hidden={!fileOk}>
            <div className="ss-field uv-field">
              <label htmlFor="uv-size">{t.outputSize}</label>
              <select
                id="uv-size" disabled={busy}
                data-tool-input="output-size"
                data-output-size="1"
                value={size}
                onChange={(e) => {setSize(e.target.value as SizeKey);setResult(null);setPhase("idle");say(t.fileReady);}}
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
                id="uv-sharp" disabled={busy}
                type="range"
                min={0}
                max={100}
                step={1}
                value={sharpen}
                data-tool-input="sharpening"
                onChange={(e) => {setSharpen(Number(e.target.value));setResult(null);setPhase("idle");say(t.fileReady);}}
              />
            </div>
            <div className="capability-actions uv-actions">
              <button
                type="button"
                className={`uv-start ${fileChosen || phase === "working" ? "ss-primary primary" : "ss-secondary"}`}
                data-jtbd-action="start"
                aria-disabled={!fileChosen && phase !== "working" ? "true" : undefined}
                aria-busy={phase === "working" ? "true" : undefined}
                onClick={() => void start().catch(() => { setPhase("error"); setProgress(null); say(t.errFailed); })}
              >
                {phase === "working" ? t.startWorking : fileChosen ? t.startReady : t.startNotReady}
              </button>
              {progress !== null && (
                <progress max={1} value={progress} className="uv-progress" aria-label="Export progress" />
              )}
            </div>

          </div>
        </div>
        <p
          data-tool-status hidden={phase === "idle" && (!fileChosen || fileOk)}
          {...(phase === "error" ? { "data-tool-error": "1", role: "alert" } : { role: "status", "aria-live": "polite" })}
          className={phase === "error" ? "uv-status uv-status-error" : "uv-status"}
        >
          {status}
          {fileOk && phase === "error" && (
            <>{" "}
              <button type="button" className="ss-secondary" data-retry-export="1" onClick={() => void start().catch(() => { setPhase("error"); setProgress(null); say(t.errFailed); })}>
                {t.retryExport}
              </button>
            </>
          )}
        </p>
        {result && (
          <div ref={resultRef} className="uv-result" data-tool-output="1" data-state="done">
            <h3>{t.resultTitle}</h3>
            <p className="uv-resultmeta">
              {result.w} × {result.h} · {result.dur}
              {" · "}{result.audio ? t.resultAudio : t.noAudio}
            </p>
            <a href={result.url} download={`upscaled-${result.w}x${result.h}.${result.ext}`} className="ss-secondary uv-download">
              {formatMessage(t.resultDownload, { format: result.label, mb: result.mb })}
            </a>
            <a href="/contact/">How did it look? Share feedback</a>
          </div>
        )}
        <p className="uv-smallprint">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <rect x="5" y="10" rx="2" width="14" height="11" /><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v4" />
          </svg>{t.localOnly}
        </p>
        <canvas ref={exportCanvasRef} className="uv-hidden-video" aria-hidden="true" />
      </form>
    </section>
  );
}
