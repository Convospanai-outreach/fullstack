"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { GlassCard } from "@/components/ui/GlassCard";
import { Button } from "@/components/ui/button";

const inputClass =
    "w-full rounded-[2px] border border-input bg-card px-4 py-3 text-foreground transition focus:border-primary focus:outline-none";

export default function ResetPasswordPage() {
    const router = useRouter();
    const [token, setToken] = useState<string | null>(null);
    const [password, setPassword] = useState("");
    const [error, setError] = useState("");
    const [submitting, setSubmitting] = useState(false);

    // Read the token once, then take it out of the address bar so analytics and history don't keep it.
    useEffect(() => {
        const fromLink = new URLSearchParams(window.location.hash.slice(1)).get("token");
        if (fromLink) window.history.replaceState(null, "", window.location.pathname);
        setToken((current) => current || fromLink || "");
    }, []);

    async function submit(e: React.FormEvent) {
        e.preventDefault();
        setSubmitting(true);
        setError("");
        try {
            const response = await fetch("/api/auth/password-reset/confirm", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token, password }),
            });
            if (response.ok) {
                router.push("/login?reset=done");
                return;
            }
            const data = await response.json().catch(() => null);
            setError(data?.error ?? "Could not change the password. Please try again.");
        } catch {
            setError("Could not change the password. Please try again.");
        }
        setSubmitting(false);
    }

    return (
        <div className="flex min-h-screen items-center justify-center p-4">
            <GlassCard className="w-full max-w-md p-8">
                <h1 className="mb-6 text-2xl font-bold text-foreground">Choose a new password</h1>
                {token === null ? (
                    <p role="status" className="text-sm text-muted-foreground">Loading...</p>
                ) : token === "" ? (
                    <p role="alert" className="text-sm text-muted-foreground">
                        This link is incomplete. Open the link from your email again, or request a new one.
                    </p>
                ) : (
                    <form onSubmit={submit} className="space-y-4">
                        <input required minLength={10} aria-label="New password" placeholder="New password (10 characters or more)" type="password" autoComplete="new-password" className={inputClass} value={password} onChange={(e) => setPassword(e.target.value)} />
                        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                        <Button type="submit" disabled={submitting} className="w-full">
                            {submitting ? "Saving..." : "Save new password"}
                        </Button>
                    </form>
                )}
                <Link href="/forgot-password" className="mt-6 block text-center text-sm text-primary underline">
                    Request a new link
                </Link>
            </GlassCard>
        </div>
    );
}
