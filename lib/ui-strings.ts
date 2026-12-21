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
  statusDone: "Done. Your upscaled video is ready below.",
  statusDoneGif: "Done. This browser cannot record video, so the export is a short GIF preview. For a full-length MP4 or WebM, open this page in Chrome, Edge or Firefox.",
  gifNote: "This browser cannot record video. The tool will export a short GIF preview instead; for a full-length MP4 or WebM, open this page in Chrome, Edge or Firefox.",
  errNotVideo: "That file is not a video file this browser can decode. Pick an MP4 or WebM file.",
  errNoRecorder: "This browser cannot record video. Try Chrome or Edge.",
  errFailed: "Something went wrong while processing this video. Try another file.",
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
  contactError: "That did not send. Try again, or write to the address above.",
  /** The billing switch above the plan cards. */
  billingMonthly: "Monthly",
  billingYearly: "Yearly",
  billingSave: "Save",
  /** How a plan's price is billed; appended after the price. */
  billingPeriod: "/month",
  /** The first column header of the comparison table. */
  planFeatureCol: "Feature",
  /** The date a table of facts was last checked. */
  lastUpdated: "Last checked",
  /** Free plan card. */
  planFreeNote: "No account, no watermark, no upload",
  planFreeF1: "Runs entirely in your browser",
  planFreeF2: "720p and 1080p output",
  planFreeF3: "MP4 or WebM, audio kept",
  planFreeF4: "No watermark, no account",
  planFreeTerms: "Free forever",
  planFreeCta: "Open the upscaler",
  /** Pro plan card. */
  planProBadge: "Recommended",
  planProMonthNote: "Cloud AI seconds, billed monthly",
  planProMonthBilling: "/month",
  planProF1: "600 cloud AI seconds a month",
  planProF2: "Up to 4K at 60 fps",
  planProF3: "Batch up to 5 videos",
  planProF4: "Priority render queue",
  planProMonthTerms: "Billed monthly, cancel anytime",
  planProMonthCta: "Start Pro",
  planProYearNote: "Everything in Pro, billed yearly",
  planProYearBilling: "/year",
  planProYearTerms: "Billed yearly, cancel anytime",
  planProYearCta: "Start Pro yearly",
  /** Studio plan card. */
  planStudioMonthNote: "For teams running weekly batches",
  planStudioMonthBilling: "/month",
  planStudioF1: "2,400 cloud AI seconds a month",
  planStudioF2: "Up to 4K at 60 fps",
  planStudioF3: "Batch up to 20 videos",
  planStudioF4: "Priority render queue",
  planStudioMonthTerms: "Billed monthly, cancel anytime",
  planStudioMonthCta: "Start Studio",
  planStudioYearNote: "Everything in Studio, billed yearly",
  planStudioYearBilling: "/year",
  planStudioYearTerms: "Billed yearly, cancel anytime",
  planStudioYearCta: "Start Studio yearly",
  /** One-time pack card. */
  planPackName: "Cloud Pack",
  planPackNote: "One-time purchase, no subscription",
  planPackF1: "160 cloud AI seconds",
  planPackF2: "Seconds never expire",
  planPackF3: "Works with any plan",
  planPackF4: "Top up any time",
  planPackTerms: "One payment, no renewal",
  planPackCta: "Buy the pack",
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
