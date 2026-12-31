import type { ComponentType } from "react";

import type { Route, SiteConfig } from "../../lib/site-config";

import type { PageContent } from "../../lib/content";

import HomePage from "./HomePage";
import AboutPage from "./AboutPage";
import ContactPage from "./ContactPage";
import CookiesPage from "./CookiesPage";
import PricingPage from "./PricingPage";
import PrivacyPage from "./PrivacyPage";
import RefundPolicyPage from "./RefundPolicyPage";
import RefundPage from "./RefundPage";
import TermsPage from "./TermsPage";
import MethodologyPage from "./MethodologyPage";
import AiVideoUpscalerPage from "./AiVideoUpscalerPage";
import VideoEnhancerPage from "./VideoEnhancerPage";
import Sora2VideoUpscalerPage from "./Sora2VideoUpscalerPage";
import NewPage from "./NewPage";

// AUTO-COMPOSED by the per-route native authoring pass — entries are
// merged per route from each accepted patch; hand edits are overwritten.
// An unregistered route renders the deterministic composition.

export type NativeRouteProps = {
  route: Route;
  content: PageContent;
  config: SiteConfig;
};

export const nativeRoutes: Record<string, ComponentType<NativeRouteProps>> = {
  "/": HomePage,
  "/about/": AboutPage,
  "/contact/": ContactPage,
  "/cookies/": CookiesPage,
  "/pricing/": PricingPage,
  "/privacy/": PrivacyPage,
  "/refund-policy/": RefundPolicyPage,
  "/refund/": RefundPage,
  "/terms/": TermsPage,
  "/methodology/": MethodologyPage,
  "/ai-video-upscaler/": AiVideoUpscalerPage,
  "/video-enhancer/": VideoEnhancerPage,
  "/sora-2-video-upscaler/": Sora2VideoUpscalerPage,
  "/new-page/": NewPage,
};

