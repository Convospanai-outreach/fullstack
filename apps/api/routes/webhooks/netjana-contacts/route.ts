import { NextRequest, NextResponse } from "next/server";
import { authorizeApiKey } from "@/lib/apiAuth";
import { handleAPIError } from "@/lib/apiResponse";
import { verifyNetjanaSignature } from "@/modules/intel/service/netjanaIntelService";
import { importNetjanaContacts, netjanaTeamAllowed, NETJANA_MAX_IMPORT } from "@/modules/netjana-data/netjanaData";

const MAX_AGE_MS = 5 * 60 * 1000;
// Deliveries already taken, kept until their timestamp is too old to pass. One API process serves this route.
const taken = new Map<string, number>();

// NetJana's "send to CraftMyFunnel". The API key names the team; the signature proves the sender.
export async function POST(req: NextRequest) {
    try {
        const auth = await authorizeApiKey(req, "leads:write");
        if (!auth.ok) return auth.response;
        if (!netjanaTeamAllowed(auth.context.teamId)) {
            return NextResponse.json({ error: "NetJana is not connected for this workspace." }, { status: 403 });
        }

        const secret = process.env["NETJANA_HMAC_SECRET"] || "";
        if (!secret) return NextResponse.json({ error: "NetJana contact delivery is not set up." }, { status: 503 });

        const rawBody = await req.text();
        const timestamp = req.headers.get("x-netjana-timestamp");
        const nonce = req.headers.get("x-netjana-nonce");
        const fresh = timestamp !== null && Math.abs(Date.now() - Date.parse(timestamp)) <= MAX_AGE_MS;
        if (!fresh || !nonce || !verifyNetjanaSignature(rawBody, req.headers.get("x-netjana-signature"), secret, timestamp, nonce)) {
            return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
        }

        let contacts: unknown;
        try {
            contacts = JSON.parse(rawBody)?.contacts;
        } catch {
            contacts = null;
        }
        if (!Array.isArray(contacts) || contacts.length > NETJANA_MAX_IMPORT || contacts.some((c) => !c || typeof c !== "object")) {
            return NextResponse.json({ error: `Send a "contacts" list of at most ${NETJANA_MAX_IMPORT}.` }, { status: 400 });
        }

        for (const [key, until] of taken) if (until < Date.now()) taken.delete(key);
        const delivery = `${auth.context.teamId}:${nonce}`;
        if (taken.has(delivery)) return NextResponse.json({ error: "This delivery was already received." }, { status: 409 });
        taken.set(delivery, Date.parse(timestamp) + MAX_AGE_MS);
        try {
            return NextResponse.json(await importNetjanaContacts(auth.context.teamId, contacts));
        } catch (error) {
            taken.delete(delivery); // a failed import may be sent again
            throw error;
        }
    } catch (error: any) {
        return handleAPIError(error);
    }
}
