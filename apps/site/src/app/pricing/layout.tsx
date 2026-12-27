import type { Metadata } from "next";
import { PRICING_TIERS, buildPricingSchema } from "@/lib/pricing";

export const metadata: Metadata = {
    title: "B2B Outreach Pricing & Plans | CraftMyFunnel",
    description: "Compare per-seat pricing for CraftMyFunnel's B2B outreach and lead follow-up plans. Review the 30-day pilot, managed campaigns, team options, and paid add-ons.",
    alternates: {
        canonical: "/pricing",
    },
    openGraph: {
        title: "B2B Outreach Pricing & Plans | CraftMyFunnel",
        description: "Compare per-seat pricing for CraftMyFunnel's B2B outreach and lead follow-up plans. Review the 30-day pilot, managed campaigns, team options, and paid add-ons.",
        url: "https://craftmyfunnel.live/pricing",
        images: [
            {
                url: "/images/brand/share-pricing.jpg",
                width: 1200,
                height: 630,
                alt: "CraftMyFunnel AI: Choose your plan",
            }
        ],
    },
};

// One JSON-LD block for the page, built from the canonical tiers in INR (the
// source of truth /billing/plans returns by default). Previously this file and
// page.tsx each rendered a separate, hardcoded USD Product block - two conflicting
// structured-data lists on one URL (F-02). page.tsx's block is now removed.
const pricingSchema = buildPricingSchema(PRICING_TIERS);

export default function PricingLayout({
    children,
}: {
    children: React.ReactNode;
}) {
    return (
        <>
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(pricingSchema) }}
            />
            {children}
        </>
    );
}
