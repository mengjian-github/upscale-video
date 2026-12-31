// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.
// A new language is then a data change: add its entry below and its pages
// under /{code}/, and no component changes.

/** Every string the site's code uses, in the primary language. */
const primary = {
  // Chrome
  menu: "Menu",
  menuClose: "Close menu",
  skipToTool: "Skip to the tool",
  footerNote: "Runs in your browser. Your video never leaves your device.",
  // Tool
  chooseFile: "Choose video",
  dropTitle: "Drop your video here",
  dropFormats: "MP4 or WebM",
  subtitle: "Sharpen an MP4 or WebM and export it in 720p or 1080p.",
  localOnly: "Your video stays on this device.",
  reading: "Reading the first frame…",
  stopped: "Export stopped. Your original video is unchanged.",
  noAudio: "No audio track",
  beforeSplit: "Before",
  afterSplit: "After",
  chooseAnother: "Choose another file",
  dropHint: "Drop an MP4 or WebM here, or choose a file. It never leaves your device.",
  fileReady: "Ready to upscale",
  outputSize: "Output size",
  output720: "720p (1280 × 720)",
  output1080: "1080p (1920 × 1080)",
  sharpening: "Sharpening",
  playPreview: "Play preview",
  pausePreview: "Pause preview",
  splitLabel: "Before / after split",
  startNotReady: "Choose a video to upscale",
  startReady: "Upscale my video",
  startWorking: "Upscaling… press to stop",
  statusIdle: "Pick a video to begin. Processing runs on your device.",
  statusLoaded: "{name} loaded. Adjust the size and sharpening, then upscale and export.",
  statusWorking: "Processing locally: resampling to {size} with {sharpen}% sharpening…",
  statusExporting: "Recording the upscaled frames…",
  statusRetrying: "Processing paused or timed out — retrying automatically ({attempt} of {total})…",
  statusDone: "Done. Your upscaled video is ready below.",
  statusDoneGif: "Done. This browser cannot record video, so the export is a short GIF preview. For a full-length MP4 or WebM, open this page in Chrome, Edge or Firefox.",
  gifNote: "This browser cannot record video. The tool will export a short GIF preview instead; for a full-length MP4 or WebM, open this page in Chrome, Edge or Firefox.",
  errNotVideo: "That file is not a video file this browser can decode. Pick an MP4 or WebM file.",
  errNoRecorder: "This browser cannot record video. Try Chrome or Edge.",
  errFailed: "Upscaling was interrupted before the export finished. Your video and settings are still loaded — tap Try again, and keep this screen awake while it works.",
  errEncoderLoad: "The GIF encoder could not load, so this export could not finish. Check your connection, then tap Try again — your video and settings are still loaded.",
  retryExport: "Try again",
  resultTitle: "Upscaled result",
  resultDownload: "Export result ({format}, {mb} MB)",
  resultAudio: "Original audio kept",
  replaceFile: "Replace video",
  // Contact form
  contactEmail: "Your email",
  contactEmailHint: "We reply to this address.",
  contactMessage: "Message",
  contactMessageHint: "What happened, and what did you expect?",
  contactSend: "Send message",
  contactSending: "Sending…",
  contactOk: "Thanks — your message was stored, and we will reply by email.",
  contactFail: "That did not go through. Please try again in a moment.",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {
};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots: formatMessage(t.toolErrorTooLarge, { limit: "50 MB" }). */
export function formatMessage(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) => (name in values ? String(values[name]) : slot));
}

/** A number as this language writes it (1,234.5 or 1.234,5). */
export function formatNumber(value: number, language: string, options?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

/** A price in its own currency, as this language writes it (R$ 29,90, 9,99 €). */
export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", { style: "currency", currency }).format(amount);
}
