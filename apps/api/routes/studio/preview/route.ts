import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { aiService } from "@/lib/aiService";
import { studioPreviewSchema } from "@/lib/validation/schemas";

export async function POST(req: NextRequest) {
    const ctx = await getCurrentContext();
    if (!ctx.teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    try {
        const body = await req.json();

        // Validate input
        const validated = studioPreviewSchema.parse(body);
        const config = validated.config;

        // The settings come first and the brief is cut to fit, so a long brief never pushes them out.
        const settings = config ? [
            `Formality: ${config.formality} of 100 (0 is casual, 100 is very formal).`,
            `Directness: ${config.directness} of 100 (0 is gentle, 100 is blunt).`,
            config.talkingPoints.length ? `Talking points: ${config.talkingPoints.join("; ").slice(0, 1000)}` : "",
            config.avoidWords.length ? `Never use these words: ${config.avoidWords.join(", ").slice(0, 500)}` : "",
        ] : [];
        const prompt = [
            "Write the content asked for below. Claim no fact that is not given here. Reply with the content only.",
            ...settings,
            (validated.mission || "").slice(0, 2500),
            (validated.context || "").slice(0, 1200),
        ].filter(Boolean).join("\n\n");

        const response = await aiService.askAI(prompt, ctx.teamId, {
            taskType: "STUDIO_PREVIEW",
            surface: "GENERIC",
            teamVoice: "copy",
        });

        return NextResponse.json({ response });
    } catch (error: any) {
        if (error.name === "ZodError") {
            return NextResponse.json({
                error: "Validation failed",
                details: error.errors
            }, { status: 400 });
        }
        const message: string = error?.message || "";
        if (message.includes("Insufficient credits")) {
            return NextResponse.json({ error: message }, { status: 402 });
        }
        if (message.includes("not allowed")) {
            return NextResponse.json({ error: message }, { status: 400 });
        }
        return NextResponse.json({ error: "Internal Error" }, { status: 500 });
    }
}
