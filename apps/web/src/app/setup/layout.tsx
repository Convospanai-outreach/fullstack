import type { ReactNode } from "react";
import { connection } from "next/server";
import ProfileCompletionGate from "@/app/(dashboard)/ProfileCompletionGate";
import DashboardShell from "@/app/(dashboard)/DashboardShell";

// Signed-in page: render per request so Next can attach proxy.ts's CSP nonce (roadmap 3.6).
// /setup sits outside the (dashboard) group, so it needs the same profile gate:
// a Google/LinkedIn account that skipped /complete-profile would otherwise land here.
// It also gets the app sidebar, so a signed-in user can leave setup and come back.
export default async function Layout({ children }: { children: ReactNode }) {
    await connection();
    return (
        <ProfileCompletionGate>
            <DashboardShell>{children}</DashboardShell>
        </ProfileCompletionGate>
    );
}
