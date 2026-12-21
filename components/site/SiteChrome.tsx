import { SiteEvents } from "../SiteEvents";
import { AccountArea } from "../AccountArea";
import { SignInNotice } from "./SiteAccount";
import type { SiteConfig, Route } from "../../lib/site-config";
import { uiStringsFor } from "../../lib/ui-strings";

const t = uiStringsFor("en");

type NavItem = { label: string; href: string };
type FooterGroup = { heading: string; links: NavItem[] };
type ChromeProps = { config: SiteConfig; route?: Route };

/** The chrome contract's nav, straight from the site's config. */
const navItems: NavItem[] = [
  { label: "Pricing", href: "/pricing/" },
  { label: "Methodology", href: "/methodology/" },
];

const footerGroups: FooterGroup[] = [
  {
    heading: "The tool",
    links: [
      { label: "Upscale Video", href: "/" },
      { label: "Pricing", href: "/pricing/" },
      { label: "Methodology", href: "/methodology/" },
    ]
  },
  {
    heading: "The site",
    links: [
      { label: "About", href: "/about/" },
      { label: "Contact", href: "/contact/" },
    ]
  },
  {
    heading: "Refunds",
    links: [
      { label: "Refund Policy", href: "/refund-policy/" },
      { label: "Request a Refund", href: "/refund/" },
    ]
  },
  {
    heading: "Legal",
    links: [
      { label: "Privacy", href: "/privacy/" },
      { label: "Terms", href: "/terms/" },
      { label: "Cookies", href: "/cookies/" },
    ]
  },
];

const navHref = (item: NavItem) => item.href;
const isActive = (href: string, path: string) => (href === "/" ? path === "/" : path.startsWith(href));

/** The shared header: brand left, links grouped, account and menu at the right. */
export function SiteHeader({ config }: ChromeProps) {
  const path = typeof window !== "undefined" ? window.location.pathname : "/";
  const links = navItems.map((item) => ({
    ...item,
    current: isActive(item.href, path),
  }));
  return (
    <header className="site-header" data-chrome="header">
      <div className="site-header-inner">
        <a className="site-brand" href="/" aria-label={`${config.brandName} home`}>
          {config.brandLogo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={config.brandLogo} alt="" width={34} height={34} className="site-brandmark" />
          ) : (
            <span className="site-brandmark site-brandmark--fallback" aria-hidden="true">{config.brandName.slice(0, 1)}</span>
          )}
          <span className="site-brandname">{config.brandName}</span>
        </a>

        <nav className="site-nav" aria-label="Main">
          {links.map((link) => (
            <a
              key={link.href}
              className="site-navlink"
              href={navHref(link)}
              aria-current={link.current ? "page" : undefined}
            >
              {link.label}
            </a>
          ))}
        </nav>

        <div className="site-account">
          <SignInNotice />
          <AccountArea />
        </div>

        <button
          type="button"
          className="site-menubtn"
          aria-expanded={false}
          aria-controls="site-mobile-menu"
        >
          {t.menu}
        </button>
      </div>
    </header>
  );
}

/**
 * The shared footer: the footer groups from config, the smallprint, and
 * SiteEvents (mounted once here so every page carries the kit's events).
 */
export function SiteFooter({ config }: ChromeProps) {
  return (
    <footer className="site-footer" data-chrome="footer">
      <div className="site-footer-inner">
        <div className="site-footer-brand">
          <p className="site-footer-name">{config.brandName}</p>
          <p className="site-footer-note">{"Upscale Video is an independent site run by its owner. Free local resizing runs on your own device and is not generative AI; paid Cloud AI plans run cloud inference after entitlement verification."}</p>
        </div>
        {footerGroups.map((group) => (
          <nav key={group.heading} className="site-footer-group" aria-label={group.heading}>
            <p className="site-footer-heading">{group.heading}</p>
            <ul className="site-footer-links">
              {group.links.map((link) => (
                <li key={link.href}>
                  <a href={link.href}>{link.label}</a>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="site-footer-small">
        <SiteEvents />
        <p>© {new Date().getFullYear()} {config.brandName}</p>
      </div>
    </footer>
  );
}
