"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import type { SiteConfig } from "../../lib/site-config";
import { uiStringsFor } from "../../lib/ui-strings";
import { SiteEvents } from "../SiteEvents";
import { SignInNotice } from "./SiteAccount";
import { AccountArea } from "../AccountArea";

const t = uiStringsFor("en");

function isActive(href: string, path: string): boolean {
  const norm = (p: string) => (p.length > 1 ? p.replace(/\/$/, "") : p) || "/";
  return norm(href) === norm(path);
}

export function SiteHeader({ config, route, currentPath }: { config: SiteConfig; route?: unknown; currentPath?: string }) {
  const path = currentPath ?? usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const nav = config.nav ?? [];
  const brand = config.brandName;
  const desktopNav = nav.filter((item) =>
    item.href !== "/" || item.label.trim().toLowerCase() !== brand.trim().toLowerCase(),
  );
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="site-header">
      <div className="site-header-inner">
        <Link href="/" className="site-brand" aria-label={config.brandName}>
          {config.brandLogo ? <img className="brand-logo" src={config.brandLogo} width={26} height={26} alt="" /> : <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true" className="site-brandmark">
            <path d="M4 15h4l2-6 2 9 2-6h6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>}
          <span>{brand}</span>
        </Link>
        <nav className="site-nav" aria-label="Main">
          {desktopNav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="site-navlink"
              aria-current={isActive(item.href, path) ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        {/* Wrapper owns .site-account: its display:none in the ≤760px media rule must beat the child's
            inline style, which a class on AccountArea's own root could not. */}
        <div className="site-account"><AccountArea /></div>
        <button
          type="button"
          className="site-menubtn"
          aria-expanded={open}
          aria-controls="site-mobile-menu"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? t.menuClose : t.menu}
        </button>
      </div>
      {open && (
        <nav id="site-mobile-menu" className="site-mobilemenu" aria-label="Main menu">
          <SignInNotice />
          <AccountArea layout="list" className="site-account-menu" />
          {nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="site-mobilelink"
              aria-current={isActive(item.href, path) ? "page" : undefined}
              onClick={() => setOpen(false)}
            >
              {item.label}
            </Link>
          ))}
        </nav>
      )}
      </header>
    </>
  );
}

export function SiteFooter({ config, route }: { config: SiteConfig; route?: unknown }) {
  const groups = config.footerGroups ?? [];
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <div className="site-footer-brand">
          <p className="site-brand site-brand-footer">
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" className="site-brandmark">
              <path d="M4 15h4l2-6 2 9 2-6h6" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>{config.brandName}</span>
          </p>
          <p className="site-footernote">{config.footerNote ?? t.footerNote}</p>
          {config.contactEmail ? (
            <p className="site-footer-contact">
              <a href={`mailto:${config.contactEmail}`}>{config.contactEmail}</a>
            </p>
          ) : null}
        </div>
        {groups.map((g) => (
          <nav key={g.title} className="site-footergroup" aria-label={g.title}>
            <h3>{g.title}</h3>
            <ul>
              {g.links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href}>{l.label}</Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="site-footer-small">
        <SiteEvents />
        <p>© {new Date().getFullYear()} {config.brandName}</p>
        <p className="footer-portal"><a href="/api/pay/portal" data-shipsite-billing-portal="true">Manage subscription</a></p>
      </div>
    </footer>
  );
}
