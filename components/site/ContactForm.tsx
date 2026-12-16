"use client";

// The site's own contact form: posts to the site's Worker (/api/_site/contact),
// which stores the message in D1 and answers with whether it was stored.
import { useState } from "react";

type Status = "idle" | "sending" | "sent" | "error";

export default function ContactForm({ heading = "Write us a message" }: { heading?: string }) {
  const [status, setStatus] = useState<Status>("idle");
  const [message, setMessage] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const email = String(data.get("email") ?? "").trim();
    const text = String(data.get("message") ?? "").trim();
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || !text) {
      setStatus("error");
      setMessage("Add your email for the reply and a short message, then send again.");
      return;
    }
    setStatus("sending");
    try {
      const response = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: String(data.get("name") ?? ""),
          email: String(data.get("email") ?? ""),
          message: String(data.get("message") ?? ""),
        }),
      });
      const body = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (response.ok && body.ok) {
        setStatus("sent");
        setMessage("Your message is stored. The owner reads every message and replies by email within a few days.");
        form.reset();
      } else {
        setStatus("error");
        setMessage(body.error ? `Your message was not stored: ${body.error}. Please try again.` : "Your message was not stored. Please try again in a moment.");
      }
    } catch {
      setStatus("error");
      setMessage("Your message was not stored — the connection failed. Please try again in a moment.");
    }
  }

  return (
    <form className="contact-form" onSubmit={submit} data-shipsite-contact noValidate>
      <h3 className="contact-form-title">{heading}</h3>
      <div className="cf-row">
        <div className="cf-field">
          <label htmlFor="cf-name">Your name</label>
          <input id="cf-name" name="name" type="text" autoComplete="name" placeholder="Alex Rivera" />
        </div>
        <div className="cf-field">
          <label htmlFor="cf-email">Email for the reply</label>
          <input id="cf-email" name="email" type="email" autoComplete="email" required placeholder="you@example.com" />
        </div>
      </div>
      <div className="cf-field">
        <label htmlFor="cf-message">Your message</label>
        <textarea id="cf-message" name="message" rows={6} required
          placeholder="What happened, what you expected, and your browser and video format if it is an export problem." />
      </div>
      <div className="cf-actions">
        <button type="submit" className="ss-primary" disabled={status === "sending"} aria-busy={status === "sending"}>
          {status === "sending" ? "Sending…" : "Send the message"}
        </button>
        <p className="contact-status" data-shipsite-status role="status" aria-live="polite"
          data-state={status === "error" ? "error" : status === "sent" ? "ok" : "empty"}>
          {message}
        </p>
      </div>
    </form>
  );
}
