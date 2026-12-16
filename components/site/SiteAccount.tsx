"use client";

// This site launches free first: the free tool needs no account, so there is no
// sign-in entry anywhere in the chrome. When the owner connects Google sign-in,
// the platform's change adds the account entry back; until then this file only
// carries the fallback text for a sign-in that landed back with a problem, shown
// always on the same host the visitor is on.

import { useEffect, useState } from "react";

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
