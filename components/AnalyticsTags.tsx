"use client";

// Loads the owner's analytics tags (lib/site-config.json → analyticsTags) on
// the production build only. Renders nothing: a useEffect appends each
// vendor's script to <head> with document.createElement, and each bootstrap
// (dataLayer, gtag, clarity queue) is ordinary code, never script text.
import { useEffect } from "react";
import { siteConfig } from "@/lib/site-config";
import { isPreviewDeployment } from "@/lib/site-config";

type AnalyticsTags = {
  ga4?: string;
  clarity?: string;
  gtm?: string;
  cloudflare?: string;
  plausible?: { src?: string; domain?: string };
};

function appendScript(src: string, attrs?: Record<string, string>) {
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  if (attrs) {
    for (const [name, value] of Object.entries(attrs)) {
      script.setAttribute(name, value);
    }
  }
  document.head.appendChild(script);
}

export default function AnalyticsTags() {
  useEffect(() => {
    if (isPreviewDeployment()) return;
    const tags = siteConfig.analyticsTags as AnalyticsTags | undefined;
    if (!tags) return;

    const w = window as unknown as {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
      clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
    };

    // Google Analytics 4
    if (tags.ga4) {
      w.dataLayer = w.dataLayer || [];
      w.gtag = function gtag(...args: unknown[]) {
        w.dataLayer!.push(args);
      };
      w.gtag("js", new Date());
      w.gtag("config", tags.ga4);
      appendScript(`https://www.googletagmanager.com/gtag/js?id=${tags.ga4}`);
    }

    // Microsoft Clarity
    if (tags.clarity) {
      w.clarity =
        w.clarity ||
        function clarity(...args: unknown[]) {
          (w.clarity!.q = w.clarity!.q || []).push(args);
        };
      appendScript(`https://www.clarity.ms/tag/${tags.clarity}`);
    }

    // Google Tag Manager
    if (tags.gtm) {
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      appendScript(`https://www.googletagmanager.com/gtm.js?id=${tags.gtm}`);
    }

    // Cloudflare Web Analytics (the beacon token from analyticsTags.cloudflare)
    if (tags.cloudflare) {
      appendScript("https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
      });
    }

    // Plausible (src read from the config, never written here)
    if (tags.plausible?.src) {
      appendScript(tags.plausible.src, {
        "data-domain": tags.plausible.domain ?? "",
        defer: "true",
      });
    }
  }, []);

  return null;
}
