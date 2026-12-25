import type { Metadata } from "next";
import type { ReactNode } from "react";
import { connection } from "next/server";
import DashboardShell from "./DashboardShell";
import ProfileCompletionGate from "./ProfileCompletionGate";
import { ViewOnlyMode } from "@/components/dashboard/ViewOnlyMode";
import { isViewOnlyMember } from "@/lib/viewerMode";

// Signed-in pages should not inherit the marketing site title.
export const metadata: Metadata = { title: "Workspace | CraftMyFunnel" };

// Signed-in pages render per request so Next can attach proxy.ts's per-request CSP nonce
// to its scripts (roadmap 3.6 part 2: strict script policy for the signed-in app only).
export default async function DashboardLayout({ children }: { children: ReactNode }) {
    await connection();
    const viewOnly = await isViewOnlyMember();
    return (
        <ProfileCompletionGate>
            {/* display: contents keeps the wrapper out of the layout; it is there so the first paint is already view-only. */}
            <div className="contents" data-view-only={viewOnly ? "true" : undefined}>
                {viewOnly && <ViewOnlyMode />}
                <DashboardShell viewOnly={viewOnly}>{children}</DashboardShell>
            </div>
        </ProfileCompletionGate>
    );
}
