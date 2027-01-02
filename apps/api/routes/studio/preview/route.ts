import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { aiService } from "@/lib/aiService";
import { enforceAIPromptPolicy, SURFACE_MAX_PROMPT_CHARS } from "@/lib/aiInputGuardrails";
import { enforceMultilineGuardrails } from "@/lib/ai/agentOutputGuardrails";
import { studioPreviewSchema } from "@/lib/validation/schemas";

export async function POST(req: NextRequest) {
    const ctx = await getCurrentContext();
    if (!ctx.teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    try {
        const body = await req.json();

        // Validate input
        const validated = studioPreviewSchema.parse(body);
        const config = validated.config;

        // The settings are sent whole and the brief is cut to the room they leave.
        const points = config?.talkingPoints.length ? `Talking points: ${config.talkingPoints.join("; ")}` : "";
        const settings = config ? [
            `Formality: ${config.formality} of 100 (0 is casual, 100 is very formal).`,
            `Directness: ${config.directness} of 100 (0 is gentle, 100 is blunt).`,
            points,
            config.avoidWords.length ? `Never use these words: ${config.avoidWords.join(", ")}` : "",
        ] : [];
        const head = [
            "Write the content asked for below. Claim no fact that is not given here. Reply with the content only.",
            ...settings,
        ].filter(Boolean).join("\n\n");
        const room = SURFACE_MAX_PROMPT_CHARS.GENERIC - head.length - 4; // 4: the blank lines before the brief's two parts
        if (room < 500) {
            return NextResponse.json({ error: "Talking points and avoid words are too long. Shorten them and try again." }, { status: 400 });
        }
        const mission = (validated.mission || "").slice(0, Math.min(2500, room));
        const context = (validated.context || "").slice(0, Math.min(1200, room - mission.length));
        const prompt = [head, mission, context].filter(Boolean).join("\n\n");
        try {
            enforceAIPromptPolicy(prompt, { surface: "GENERIC", label: "Brief" });
        } catch (error) {
            return NextResponse.json({ error: (error as Error).message }, { status: 400 });
        }

        const raw = await aiService.askAI(prompt, ctx.teamId, {
            taskType: "STUDIO_PREVIEW",
            surface: "GENERIC",
            teamVoice: "copy",
            disableGuardrails: true,
        });
        // The shared checks, line by line so the layout survives, against the facts the brief gave.
        const response = enforceMultilineGuardrails(raw, {
            sourceContext: [mission, context, points].join("\n"),
            strictGrounding: true,
        }).text;

        // Every line can be dropped: say so, and the page keeps what it was showing.
        if (!response) {
            return NextResponse.json({ error: "The draft used facts your brief does not give, so it was not kept. Add them to the brief and try again." }, { status: 422 });
        }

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
        return NextResponse.json({ error: "Internal Error" }, { status: 500 });
    }
}
