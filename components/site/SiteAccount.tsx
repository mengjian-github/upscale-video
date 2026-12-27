"use client";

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
    if (kind && Object.hasOwn(MESSAGES, kind)) setNote(MESSAGES[kind]);
    if (kind || params.get("signed_in")) {
      params.delete("sign_in");
      params.delete("signed_in");
      const rest = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${rest ? `?${rest}` : ""}`);
    }
  }, []);
  // The sign-in controls themselves live in AccountArea (header + this menu);
  // this component only clears the ?sign_in landing notice.
  if (!note) return null;
  return <p className="site-signin-note" role="status">{note}</p>;
}

// Mounted only after the platform ends free-first launch.
function VisitorAccount() {
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    async function load() {
      const status = await fetch("/api/auth/config", { cache: "no-store" });
      if (!status.ok || !(await status.json()).sign_in_ready) return;
      const session = await fetch("/api/auth/me", { cache: "no-store" });
      if (session.status === 401) setSignedIn(false);
      else if (session.ok && (await session.json()).signed_in) setSignedIn(true);
    }
    void load().catch(() => setSignedIn(null));
  }, []);
  async function logout() {
    try {
      const result = await fetch("/api/auth/logout", { method: "POST" });
      if (!result.ok || !(await result.json()).ok) throw new Error();
      setSignedIn(false);
      setError(false);
    } catch { setError(true); }
  }
  if (signedIn === null) return null;
  return signedIn ? <div>
    <button type="button" onClick={logout}>Sign out of Upscale Video</button>
    {error && <p role="alert">Could not sign out. Please try again.</p>}
  </div> : <details>
    <summary>Sign in to Upscale Video</summary>
    <p>Upscale Video signs you in directly with Google and keeps your account and session itself. We use your Google ID and verified email to recognize you and manage your session. Google also shares your name and picture, which we don’t save. You can remove access under Connections in your Google Account.</p>
    <a href="/privacy/">Privacy policy</a>{" · "}
    <button type="button" onClick={() => location.assign("/api/auth/google/start?returnTo=" + encodeURIComponent(location.pathname))}>Continue with Google</button>
  </details>;
}
