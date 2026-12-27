import { NextResponse } from "next/server";
import { GET as approvals } from "../approvals/route";
import { GET as journey } from "../dashboard/journey/route";
import { GET as hiddenFeatures } from "../settings/hidden-features/route";
import { GET as siteBanner } from "../site-banner/route";

export const dynamic = "force-dynamic";

// The parts of the page frame this app answers itself, in one answer. The rest come from the API's /frame.
const PARTS: Record<string, () => Promise<Response>> = {
    "approvals": approvals,
    "dashboard/journey": journey,
    "settings/hidden-features": hiddenFeatures,
    "site-banner": siteBanner,
};

export async function GET() {
    const parts = await Promise.all(Object.entries(PARTS).map(async ([name, get]) => {
        try {
            const answer = await get();
            return [name, { status: answer.status, body: await answer.json() }] as const;
        } catch (error) {
            console.error(`[api:frame] ${name}`, error);
            return [name, { status: 500, body: { error: "Unavailable" } }] as const;
        }
    }));
    return NextResponse.json(Object.fromEntries(parts));
}
