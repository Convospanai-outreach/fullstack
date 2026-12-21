import { NextResponse } from "next/server";
import { vectorStore } from "../service/vectorStore";
import { getCurrentContext } from "@/lib/auth";
import { internalErrorMessage } from "@/lib/internalError";

export async function POST(req: Request) {
    try {
        const { teamId } = await getCurrentContext();
        if (!teamId) {
            return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
        }

        const body = await req.json();
        const { query, limit } = body;

        if (!query) {
            return NextResponse.json(
                { ok: false, error: "query is required" },
                { status: 400 }
            );
        }

        const requested = Number(limit);
        const safeLimit = Number.isInteger(requested) && requested >= 1 ? Math.min(requested, 20) : 5;
        const results = await vectorStore.search(String(query), teamId, safeLimit);
        return NextResponse.json({ ok: true, results });
    } catch (err: any) {
        return NextResponse.json(
            { ok: false, error: internalErrorMessage(err) },
            { status: 500 }
        );
    }
}
