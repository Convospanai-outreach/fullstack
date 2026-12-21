"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { GlassCard } from "@/components/ui/GlassCard";
import { Button } from "@/components/ui/button";
import { Loader2, CheckCircle2, XCircle } from "lucide-react";
import { toast } from "sonner";
import { getBrowserApiBase } from "@/lib/api/browserBase";
import { trackCustomEvent } from "@/components/analytics/GoogleAnalytics";

export default function VerifyEmailPage() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const token = searchParams.get("token");

    const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
    const [message, setMessage] = useState("");

    useEffect(() => {
        if (!token) {
            setStatus("error");
            setMessage("No verification token provided");
            return;
        }

        verifyEmail(token);
    }, [token]);

    const verifyEmail = async (token: string) => {
        try {
            const response = await fetch(`${getBrowserApiBase()}/auth/verify-email`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token }),
            });
            const data = await response.json();

            if (response.ok && data.success) {
                setStatus("success");
                setMessage("Email verified successfully!");
                // GA4 recommended event for a completed signup; a reused link fails above, so this fires once per account.
                trackCustomEvent("sign_up", { method: "email" });

                // Redirect to dashboard after 2 seconds
                setTimeout(() => {
                    router.push("/dashboard");
                }, 2000);
            } else {
                setStatus("error");
                setMessage(data.error || "Verification failed");
            }
        } catch (error) {
            setStatus("error");
            setMessage("Failed to verify email. Please try again.");
        }
    };

    const handleResend = async () => {
        try {
            const response = await fetch(getBrowserApiBase() + "/auth/resend-verification", {
                method: "POST"
            });

            if (response.ok) {
                toast.success("Verification email sent! Check your inbox.");
            } else {
                toast.error("Failed to send verification email");
            }
        } catch (error) {
            toast.error("An error occurred");
        }
    };

    return (
        <div className="min-h-screen flex items-center justify-center p-4 bg-background">
            <GlassCard className="w-full max-w-md p-8">
                <div className="text-center">
                    {status === "loading" && (
                        <>
                            <Loader2 className="w-16 h-16 mx-auto mb-4 text-primary animate-spin" />
                            <h1 className="text-2xl font-bold text-foreground mb-2">
                                Verifying your email...
                            </h1>
                            <p className="text-muted-foreground">Please wait a moment</p>
                        </>
                    )}

                    {status === "success" && (
                        <>
                            <CheckCircle2 className="w-16 h-16 mx-auto mb-4 text-success" />
                            <h1 className="text-2xl font-bold text-foreground mb-2">
                                {message}
                            </h1>
                            <p className="text-muted-foreground mb-6">
                                Redirecting you to the dashboard...
                            </p>
                            <Loader2 className="w-6 h-6 mx-auto text-primary animate-spin" />
                        </>
                    )}

                    {status === "error" && (
                        <>
                            <XCircle className="w-16 h-16 mx-auto mb-4 text-destructive" />
                            <h1 className="text-2xl font-bold text-foreground mb-2">
                                Verification Failed
                            </h1>
                            <p className="text-muted-foreground mb-6">{message}</p>

                            <div className="space-y-3">
                                <Button
                                    onClick={handleResend}
                                    variant="default"
                                    className="w-full"
                                >
                                    Resend Verification Email
                                </Button>
                                <Button
                                    onClick={() => router.push("/login")}
                                    variant="outline"
                                    className="w-full"
                                >
                                    Go to Login
                                </Button>
                            </div>
                        </>
                    )}
                </div>
            </GlassCard>
        </div>
    );
}
