import { LANDING_COPY_RULES, HUMAN_VOICE_RULES } from "@/lib/ai/writingRules";
import type { LandingBrief } from "./types";

export function buildBriefPrompt(input: {
    campaignName: string;
    prompt: string;
    framework?: string | null;
    assetText: string;
    icp?: Record<string, unknown>;
    sellingPoints: string[];
}) {
    return `
You are a B2B landing-page strategist.
Return strict JSON only with keys:
challenge, solution, benefit, framework, audience, proofPoints.

Campaign Name:
${input.campaignName}

Marketer Prompt:
${input.prompt}

Target ICP:
${input.icp ? JSON.stringify(input.icp) : "None"}

Preferred Framework:
${input.framework ?? "AUTO"}

Asset Context:
${input.assetText || "None"}
${input.sellingPoints.map((line) => `\n${line}\n`).join("")}
Rules:
- Ground challenge/solution/benefit and audience in the Target ICP when provided.
- Keep challenge/solution/benefit concise and specific.
- If framework is provided, keep it unchanged.
- audience must be an array of short audience descriptors.
- proofPoints must be an array of practical claims, avoid fabricated numbers.
`.trim();
}

export function buildWireframePrompt(input: {
    brief: LandingBrief;
    campaignName: string;
    sellingPoints: string[];
}) {
    return `
You design conversion-focused landing pages.
Return strict JSON array with exactly 3 wireframe options.
Each option keys: title, description, framework, sections.
Each section keys: id, type, heading, body, bullets, ctaLabel, imagePrompt.

Campaign Name:
${input.campaignName}

Brief JSON:
${JSON.stringify(input.brief)}
${input.sellingPoints.map((line) => `\n${line}\n`).join("")}
Rules:
- Keep sections ordered from hero to conversion.
- Use only these section types:
hero, challenge_solution, pain_points, benefits, proof, logos, faq, cta_form, final_cta, footer
- Exactly 8 to 10 sections per option.
- State only results, customers, awards or guarantees that are in the brief or the selling points. When proofPoints is empty, use the proof section to say how it works.
- Keep copy practical and concise.
- For "hero" and "proof" sections only, include imagePrompt: a short, concrete
  visual description (no text/logos) suitable for an image generation model.
  Omit imagePrompt for every other section type.

${LANDING_COPY_RULES}

${HUMAN_VOICE_RULES}
`.trim();
}
