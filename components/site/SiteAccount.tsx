"use client";

// The header's sign-in entry for this site. It renders the account area only when
// GET /api/auth/config says Google sign-in is connected on the Worker
// (sign_in_ready): until then there is no sign-in control at all — the site's free
// tier needs no account — and the moment the owner saves GOOGLE_CLIENT_ID and
// GOOGLE_CLIENT_SECRET the entry appears by itself, with no new build.
// The fallback text for a sign-in that came back with a problem (?sign_in=…) is
// shown by SignInNotice, always on the same host the visitor is on.

import { useEffect, useState } from "react";
import { AccountArea } from "../AccountArea";

export function SiteAccount({ layout = "menu" }: { layout?: "menu" | "list" }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let mounted = true;
    fetch("/api/auth/config", { credentials: "same-origin", headers: { accept: "application/json" }, cache: "no-store" })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => { if (mounted) setReady(Boolean(body?.sign_in_ready)); })
      .catch(() => { /* stays hidden */ });
    return () => { mounted = false; };
  }, []);
  if (!ready) return null;
  return (
    <div className={layout === "list" ? "site-account site-account-list" : "site-account"}>
      <AccountArea layout={layout} />
    </div>
  );
}

const MESSAGES: Record<string, string> = {
  google_auth_not_configured: "Google sign-in isn't connected on this site yet. The free tool still works without an account.",
  oauth_failed: "Sign-in didn't complete. Please try again.",
};

/** Clear text when a sign-in lands back with a problem; never a cross-host redirect. */
export function SignInNotice() {
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const kind = params.get("sign_in");
    if (kind && MESSAGES[kind]) setNote(MESSAGES[kind]);
    if (kind || params.get("signed_in")) {
      params.delete("sign_in");
      params.delete("signed_in");
      const rest = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
    }
  }, []);
  if (!note) return null;
  return <p className="site-signin-note" role="status">{note}</p>;
}
