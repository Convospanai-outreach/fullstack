"use client";
import { SessionProvider } from "next-auth/react";
import { usePathname } from "next/navigation";
import { PostHogIdentify } from "@/components/analytics/PostHogIdentify";

export function Providers({ children, session }: any) {
    const pathname = usePathname();

    const sessionFreePrefixes = [
        "/", "/about", "/contact", "/pricing",
        "/login", "/signup", "/privacy", "/terms",
        "/security", "/support", "/data-deletion",
        "/google-api-disclosure", "/trust", "/funnel", "/industries", "/regions", "/help", "/faq",
        "/verify-email", "/forgot-password", "/magic-link",
    ];

    const disableSessionProvider = sessionFreePrefixes.some(
        (prefix) => pathname === prefix || pathname?.startsWith(`${prefix}/`)
    );

    if (disableSessionProvider) {
        return <>{children}</>;
    }

    return (
        <SessionProvider session={session}>
            <PostHogIdentify />
            {children}
        </SessionProvider>
    );
}
