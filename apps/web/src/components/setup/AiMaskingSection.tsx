"use client";

import { useState } from "react";

// Onboarding, beside the edge node: a paid add-on we grant per workspace. The server refuses to switch it on without the grant.
export default function AiMaskingSection({ apiBase, purchased, initiallyOn, endsAt }: { apiBase: string; purchased: boolean; initiallyOn: boolean; endsAt?: string | null }) {
  const [on, setOn] = useState(initiallyOn);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: boolean) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${apiBase.replace(/\/$/, "")}/settings/governance`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ maskAiPersonalData: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data?.error === "string" ? data.error : "Could not save. Ask a workspace admin to change this.");
      setOn(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-lg border border-foreground/10 bg-background/60 p-5">
      <h3 className="text-lg font-semibold text-foreground">Hide personal data from AI models (paid add-on)</h3>
      <p className="mt-2 text-sm text-muted-foreground">
        Emails, Indian mobile numbers, PAN, Aadhaar and known names become placeholders before your text goes to an AI model, and come back in the result. If that fails, nothing is sent.
      </p>
      {endsAt && <p className="mt-2 text-sm text-warning">This add-on ends on {new Date(endsAt).toLocaleString()}. <a className="underline" href="https://craftmyfunnel.live/contact" target="_blank" rel="noreferrer">Contact us</a> to keep it.</p>}
      {purchased || on ? (
        <div className="mt-4 space-y-3">
          <p className="text-sm text-foreground" role="status">{on ? "On for this workspace." : "Included in your package. Not switched on yet."}</p>
          <p className="text-xs text-muted-foreground">Batch drafting is not available while this is on. You can change it later in Workspace policies.</p>
          {error && <p className="text-xs text-chart-4" role="alert">{error}</p>}
          <button
            type="button"
            data-write onClick={() => save(!on)}
            disabled={saving}
            className="rounded-lg bg-primary/90 px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-primary/80 disabled:opacity-60"
          >
            {saving ? "Saving..." : on ? "Turn off" : "Turn on"}
          </button>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          Only needed if you&apos;ve bought it. Skip this otherwise, or{" "}
          <a className="underline" href="https://craftmyfunnel.live/contact" target="_blank" rel="noreferrer">ask us to add it</a>.
        </p>
      )}
    </section>
  );
}
