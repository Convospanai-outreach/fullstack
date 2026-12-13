"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { LogoMark } from "@/components/brand/LogoMark";

type InvitationPreview = {
    email: string;
    role: string;
    teamName: string;
    expiresAt: string;
};

export default function AcceptInvitePage() {
    const searchParams = useSearchParams();
    const token = searchParams.get("token") || "";

    const [status, setStatus] = useState<"loading" | "valid" | "joined" | "invalid">("loading");
    const [invitation, setInvitation] = useState<InvitationPreview | null>(null);
    const [error, setError] = useState("");
    const [signedInAs, setSignedInAs] = useState<string | null>(null);
    const [joining, setJoining] = useState(false);
    const [joinError, setJoinError] = useState("");
    const [joinedTeam, setJoinedTeam] = useState("");

    useEffect(() => {
        fetch("/api/auth/session")
            .then((res) => res.json())
            .then((session) => setSignedInAs(session?.user?.email ?? null))
            .catch(() => setSignedInAs(null));
    }, []);

    const join = async () => {
        setJoining(true);
        setJoinError("");
        try {
            const res = await fetch("/api/invitations/accept", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token }),
            });
            if (res.ok) {
                // Joining can change the account's role; refresh the session before leaving. A failure
                // here only delays that, so it doesn't stop the redirect.
                try {
                    const { csrfToken } = await (await fetch("/api/auth/csrf")).json();
                    await fetch("/api/auth/session", {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ csrfToken, data: {} }),
                    });
                } catch {}
                window.location.assign("/dashboard");
                return;
            }
            const data = await res.json().catch(() => ({}));
            setJoinError(data.error || "Couldn't join the team. Try again.");
        } catch {
            setJoinError("Couldn't join the team. Try again.");
        }
        setJoining(false);
    };

    useEffect(() => {
        if (!token) {
            setStatus("invalid");
            setError("This invite link is missing a token.");
            return;
        }

        fetch(`/api/invitations/accept?token=${encodeURIComponent(token)}`)
            .then((res) => res.json())
            .then((data) => {
                if (data.valid) {
                    setInvitation(data.invitation);
                    setStatus("valid");
                } else if (data.joinedTeam) {
                    setJoinedTeam(data.joinedTeam);
                    setStatus("joined");
                } else {
                    setError(data.error || "This invite link is no longer valid.");
                    setStatus("invalid");
                }
            })
            .catch(() => {
                setError("Unable to check this invite link right now.");
                setStatus("invalid");
            });
    }, [token]);

    return (
        <div className="flex min-h-screen items-center justify-center bg-background px-4 py-12 text-foreground">
            <div className="w-full max-w-md">
                <Link href="/" className="mb-8 flex items-center justify-center gap-2 text-xl font-black text-foreground">
                    <LogoMark priority variant="cream" className="h-9 w-9" />
                    CraftMyFunnel AI
                </Link>

                <div className="rounded-2xl border border-input bg-card p-6 text-center">
                    {status === "loading" && (
                        <p className="text-sm text-muted-foreground">Checking your invite...</p>
                    )}

                    {status === "invalid" && (
                        <>
                            <p className="text-sm text-destructive">{error}</p>
                            <Link
                                href="/login"
                                className="mt-4 inline-block rounded-none bg-card border border-border px-4 py-2 text-sm font-semibold text-foreground hover:bg-accent"
                            >
                                Go to login
                            </Link>
                        </>
                    )}

                    {status === "joined" && (
                        <>
                            <p className="text-sm text-muted-foreground">You&apos;re in {joinedTeam}.</p>
                            <button
                                type="button"
                                onClick={join}
                                disabled={joining}
                                className="mt-4 inline-block rounded-none bg-card border border-border px-4 py-2 text-sm font-semibold text-foreground hover:bg-accent disabled:opacity-50"
                            >
                                Open dashboard
                            </button>
                            {joinError && <p role="alert" className="mt-3 text-sm text-destructive">{joinError}</p>}
                        </>
                    )}

                    {status === "valid" && invitation && (
                        <>
                            <p className="text-sm text-muted-foreground">
                                You&apos;ve been invited to join
                            </p>
                            <p className="mt-1 text-lg font-bold text-foreground">{invitation.teamName}</p>
                            <p className="mt-3 text-sm text-muted-foreground">
                                {invitation.email} &middot; {invitation.role}
                            </p>
                            {!signedInAs ? (
                                <>
                                    <Link
                                        href={`/signup?token=${encodeURIComponent(token)}`}
                                        className="mt-6 inline-block rounded-none bg-card border border-border px-4 py-2 text-sm font-semibold text-foreground hover:bg-accent"
                                    >
                                        Accept invite &amp; sign up
                                    </Link>
                                    <Link
                                        href={`/login?callbackUrl=${encodeURIComponent(`/accept-invite?token=${encodeURIComponent(token)}`)}`}
                                        className="mt-3 block text-sm text-muted-foreground underline hover:text-foreground"
                                    >
                                        Already have an account? Sign in to join
                                    </Link>
                                </>
                            ) : signedInAs.toLowerCase() === invitation.email.toLowerCase() ? (
                                <>
                                    <button
                                        type="button"
                                        onClick={join}
                                        disabled={joining}
                                        className="mt-6 inline-block rounded-none bg-card border border-border px-4 py-2 text-sm font-semibold text-foreground hover:bg-accent disabled:opacity-50"
                                    >
                                        {joining ? "Joining..." : "Join team"}
                                    </button>
                                    {joinError && <p role="alert" className="mt-3 text-sm text-destructive">{joinError}</p>}
                                </>
                            ) : (
                                <p className="mt-6 text-sm text-muted-foreground">
                                    You&apos;re signed in as {signedInAs}. Sign out, then open this link again.
                                </p>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
