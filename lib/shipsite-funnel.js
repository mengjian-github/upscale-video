// The selling funnel's one delegate. Reports paywall_shown and cta_click from
// the data-shipsite-paywall / data-shipsite-cta marks; the first install on a
// page wins. Aggregate only: no identifiers beyond the page's own report path.
export const eventAliases = {
  paywall: "paywall_shown",
  paywall_shown: "paywall_shown",
  cta: "cta_click",
  cta_click: "cta_click",
  price_view: "price_view",
  first_paid_use: "first_paid_use",
};

const seenPaywalls = new WeakSet();

export function installShipsiteFunnel(track, mayReport) {
  if (typeof window === "undefined") return null;
  if (window.__shipsiteFunnelInstalled) return window.__shipsiteFunnelInstalled;
  const report = function (name, props) {
    if (mayReport && !mayReport()) return;
    track(name, props);
  };

  function readCta(el) {
    const props = {};
    if (el.dataset.product) props.product = el.dataset.product;
    if (el.dataset.shipsiteOffer) props.offer = el.dataset.shipsiteOffer;
    if (el.dataset.shipsiteMoment) props.moment = el.dataset.shipsiteMoment;
    if (el.dataset.variant) props.variant = el.dataset.variant;
    if (el.dataset.experiment) props.experiment = el.dataset.experiment;
    return props;
  }

  const onClick = function (event) {
    const el = event.target instanceof Element ? event.target.closest("[data-shipsite-cta]") : null;
    if (el) report("cta_click", Object.assign({ path: location.pathname }, readCta(el)));
  };

  const scan = function () {
    document.querySelectorAll("[data-shipsite-paywall]").forEach(function (el) {
      if (seenPaywalls.has(el)) return;
      seenPaywalls.add(el);
      const props = { path: location.pathname };
      if (el.dataset.shipsiteMoment) props.moment = el.dataset.shipsiteMoment;
      if (el.dataset.shipsiteOffer) props.offer = el.dataset.shipsiteOffer;
      if (el.dataset.variant) props.variant = el.dataset.variant;
      if (el.dataset.experiment) props.experiment = el.dataset.experiment;
      report("paywall_shown", props);
    });
  };

  document.addEventListener("click", onClick, true);
  const observer = new MutationObserver(scan);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  scan();
  const handle = {
    disconnect: function () {
      document.removeEventListener("click", onClick, true);
      observer.disconnect();
      delete window.__shipsiteFunnelInstalled;
    },
  };
  window.__shipsiteFunnelInstalled = handle;
  return handle;
}
