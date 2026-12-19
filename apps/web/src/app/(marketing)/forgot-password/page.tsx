"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft, MailCheck, ShieldCheck } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Button } from "@/components/ui/button";
import { SectionHeader } from "@/components/ui/SectionHeader";

export default function ForgotPasswordPage() {
    const [email, setEmail] = useState("");
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const [submitting, setSubmitting] = useState(false);

    async function submit(e: React.FormEvent) {
        e.preventDefault();
        setSubmitting(true);
        setMessage("");
        setError("");
        try {
            const response = await fetch("/api/auth/password-reset/request", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ email }),
            });
            if (response.ok) {
                setMessage("If that address has a password account, we've sent a link. It expires in an hour. If you sign in with Google or LinkedIn, use that button on the sign-in page.");
            } else {
                setError("Too many attempts. Please wait a few minutes and try again.");
            }
        } catch {
            setError("Could not send the request. Please try again.");
        } finally {
            setSubmitting(false);
        }
    }

    return (
        <div className="min-h-screen p-4">
            <div className="relative mx-auto flex min-h-screen w-full max-w-4xl items-center justify-center py-10">
                <div className="grid w-full gap-8 lg:grid-cols-[1fr,0.95fr]">
                    <div className="space-y-6 self-center">
                        <SectionHeader title="Reset password" subtitle="We will email a recovery link so you can get back to the workspace." />
                        <p className="max-w-xl text-base text-muted-foreground">
                            Use the work email tied to your account. After reset, you can return to setup, dashboard approvals, and campaign controls without losing progress.
                        </p>
                        <div className="rounded-2xl border border-input bg-card p-5 text-sm text-muted-foreground">
                            <div className="flex items-center gap-2 font-medium text-foreground">
                                <MailCheck className="h-4 w-4 text-primary" />
                                What happens next
                            </div>
                            <p className="mt-3">1. Enter your email.</p>
                            <p className="mt-1">2. Open the recovery link we send.</p>
                            <p className="mt-1">3. Set a new password and return to sign in.</p>
                        </div>
                    </div>

                    <GlassCard>
                        <form onSubmit={submit} className="space-y-6">
                            <div>
                                <label htmlFor="reset-email" className="mb-2 block text-sm font-medium text-muted-foreground">Work email</label>
                                <input
                                    type="email"
                                    required
                                    id="reset-email"
                                    autoComplete="email"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    className="w-full rounded-[2px] border border-input bg-card px-4 py-3 text-foreground transition focus:border-primary focus:outline-none"
                                    placeholder="you@company.com"
                                />
                            </div>

                            <Button type="submit" disabled={submitting} className="w-full border-0 bg-primary text-primary-foreground hover:bg-primary/90">
                                {submitting ? "Sending..." : "Send recovery link"}
                            </Button>
                            {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
                            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                        </form>

                        <div className="mt-6 flex items-center justify-center gap-2 text-xs text-muted-foreground">
                            <ShieldCheck className="h-3.5 w-3.5 text-success/70" />
                            <span>Recovery is sent only to the email address on the account</span>
                        </div>

                        <Link href="/login" className="mt-6 flex items-center justify-center gap-2 text-sm text-primary transition hover:text-primary">
                            <ArrowLeft className="h-4 w-4" />
                            Back to sign in
                        </Link>
                    </GlassCard>
                </div>
            </div>
        </div>
    );
}
