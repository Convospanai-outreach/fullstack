import { notFound } from "next/navigation";
import { GrowthPulse } from "@/components/analytics/GrowthPulse";
import { prisma } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function GrowthPulsePage() {
    // Superadmin platform switch "growth_pulse" (lib/flags/config.ts), default off.
    const pulse = await prisma.featureFlag.findUnique({ where: { key: "growth_pulse" }, select: { isEnabled: true } });
    if (!pulse?.isEnabled) notFound();

    return (
        <div className="space-y-6">
            <GrowthPulse />
        </div>
    );
}
