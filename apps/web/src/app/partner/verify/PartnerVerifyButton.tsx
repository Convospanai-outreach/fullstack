"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";

export default function PartnerVerifyButton({ token }: { token: string }) {
    const [error, setError] = useState<string | null>(token ? null : "This sign-in link is incomplete. Ask for a new one.");
    const [signingIn, setSigningIn] = useState(false);

    const signIn = async () => {
        setSigningIn(true);
        setError(null);
        try {
            const res = await fetch("/api/partner/session", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token }),
            });
            if (res.ok) {
                window.location.assign("/partner");
                return;
            }
            const data = (await res.json().catch(() => ({}))) as { error?: string };
            setError(data.error ?? "This sign-in link didn't work. Ask for a new one.");
        } catch {
            setError("Something went wrong. Try again in a minute.");
        }
        setSigningIn(false);
    };

    return (
        <div className="mt-5 space-y-3">
            {error && (
                <p role="alert" className="text-sm text-destructive">
                    {error} <a href="/partner/login" className="underline">Get a new link</a>
                </p>
            )}
            {token && (
                <Button type="button" onClick={() => void signIn()} disabled={signingIn} className="w-full">
                    {signingIn ? "Signing in..." : "Sign in"}
                </Button>
            )}
        </div>
    );
}
