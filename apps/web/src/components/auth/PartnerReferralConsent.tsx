"use client";

import { useEffect, useState } from "react";

const CONSENT_COOKIE = "cmf_ref_consent";

// Asked only after a partner's link, and only until answered. Separate from analytics consent: it
// covers one thing, keeping which partner link was used for up to 60 days so the partner is
// credited if the visitor signs up on a later visit.
export default function PartnerReferralConsent({ fromPartner }: { fromPartner: boolean }) {
    const [show, setShow] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        const answered = document.cookie.split("; ").some((c) => c.startsWith(`${CONSENT_COOKIE}=`));
        setShow(fromPartner && !answered);
    }, [fromPartner]);

    const answer = async (remember: boolean) => {
        setSaving(true);
        try {
            await fetch("/api/referrals/consent", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ remember }),
            });
        } finally {
            setShow(false);
            setSaving(false);
        }
    };

    if (!show) return null;
    return (
        <div role="region" aria-label="Partner referral" className="mb-5 border border-border bg-card px-4 py-3 text-sm text-foreground">
            <p>
                A partner sent you here. If you sign up on a later visit, may we remember their link for up to 60 days so
                they are credited? We keep only which link you used.{" "}
                <a href="/privacy" className="underline">Privacy policy</a>
            </p>
            <div className="mt-3 flex gap-2">
                <button
                    type="button"
                    disabled={saving}
                    onClick={() => void answer(false)}
                    className="border border-border px-3 py-1.5 text-xs font-medium hover:bg-accent"
                >
                    No thanks
                </button>
                <button
                    type="button"
                    disabled={saving}
                    onClick={() => void answer(true)}
                    className="bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:bg-primary/80"
                >
                    Remember for 60 days
                </button>
            </div>
        </div>
    );
}
