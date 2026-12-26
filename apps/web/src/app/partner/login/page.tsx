"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/Input";

export default function PartnerLoginPage() {
    const [email, setEmail] = useState("");
    const [message, setMessage] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [sending, setSending] = useState(false);

    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        setSending(true);
        setError(null);
        try {
            const res = await fetch("/api/partner/login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email }),
            });
            const data = (await res.json().catch(() => ({}))) as { message?: string; error?: string };
            if (res.ok) setMessage(data.message ?? "Check your email for a sign-in link.");
            else setError(data.error ?? "Something went wrong. Try again in a minute.");
        } catch {
            setError("Something went wrong. Try again in a minute.");
        } finally {
            setSending(false);
        }
    };

    return (
        <div className="flex min-h-screen items-center justify-center bg-background px-4 text-foreground">
            <div className="w-full max-w-sm border border-border bg-card p-6">
                <h1 className="text-lg font-semibold">Partner sign-in</h1>
                <p className="mt-1 text-sm text-muted-foreground">We&apos;ll email you a link that signs you in once.</p>
                {message ? (
                    <p role="status" className="mt-5 text-sm">{message}</p>
                ) : (
                    <form onSubmit={submit} className="mt-5 space-y-3">
                        <Input
                            type="email"
                            required
                            autoComplete="email"
                            placeholder="you@agency.com"
                            aria-label="Email"
                            className="text-base"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                        />
                        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                        <Button type="submit" disabled={sending} className="w-full">
                            {sending ? "Sending..." : "Email me a sign-in link"}
                        </Button>
                    </form>
                )}
            </div>
        </div>
    );
}
