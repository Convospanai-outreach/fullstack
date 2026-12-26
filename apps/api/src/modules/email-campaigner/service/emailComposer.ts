/**
 * emailComposer.ts
 * AI-powered email composition for the three-node outreach sequence.
 *
 * Node A → Cold email (signal-driven, 90-120 words)
 * Node B → 3-day follow-up for opens with no reply (cost/consequence angle, 60-80 words)
 * Node C → 5-day follow-up for no opens (pattern-interrupt, ultra-short, 2 sentences max)
 *
 * Uses Claude Sonnet 4 via the /api/ai/proxy or falls back to Gemini via aiStatsService.
 */
import { aiService } from "@/lib/aiService";
import { aiTellsForCritic, stripEmDashes } from "@/lib/ai/aiTells/aiTells";
import { COLD_EMAIL_RULES, FOLLOW_UP_RULES, HUMAN_VOICE_RULES, TONE_BY_READER } from "@/lib/ai/writingRules";
import { TOON } from "@/lib/ai/TOON";
import { LearningService } from "@/modules/learning/learningService";
import { KnowledgeOrchestrator } from "@/modules/knowledge/services/knowledgeOrchestrator";
import { clampGeneratedText, enforceAIPromptPolicy } from "@/lib/aiInputGuardrails";
import { enforceMultilineGuardrails } from "@/lib/ai/agentOutputGuardrails";
import type { Rubric } from "@/evals/copy/evalData";
import { briefEnabled, loadCampaignBrief } from "./copyBrief";
import { buildProvenance, type CopyProvenance } from "./copyProvenance";
import { jevScreenEnabled, screenDraft } from "./draftScreen";
import { renderAudienceSection } from "./audienceRules";
import { loadCopyContext, renderCopyContext, retrievalEnabled, type CopyContext } from "./copyContext";
import { buildRubricCritiquePrompt, loadCriticRubric, readRubricVerdict } from "./rubricCritic";
import { ANGLE_MARKER, researchCriterion } from "../research/researchMatch";
import { findUngroundedClaims } from "./groundedClaims";

const knowledgeOrchestrator = new KnowledgeOrchestrator();

// ─── Node A Types ─────────────────────────────────────────────────────────────
export interface NodeAInput {
    prospect_name: string;
    prospect_title: string;
    prospect_company: string;
    pain_context: string;
    outreach_timing: string;
    avoid_topics: string[];
    hypothesis: string;
    signal_type: string;
    extracted_signal: string;
    sender_name: string;
    sender_email: string;
    tone?: string;
    voice?: string;
    formulation?: string;
    greeting_style?: string;
    sign_off?: string;
    cta_style?: string;
    constraints?: string;
    knowledge_context?: string;
    campaign_brief?: string;
    audience_context?: string;
    memories?: string[];
}

export interface NodeAOutput {
    subject: string;
    body: string;
    internal_notes: string;
    // True when the critic's verdict could not be used, so nothing checked this draft.
    unreviewed?: boolean;
    // Set when the draft states a number, link or address that is not in what the writer was given.
    // The text is left as written; a person must read it before it is sent.
    ungrounded?: string[];
    // Which prompt versions and settings wrote this draft (see copyProvenance.ts).
    provenance?: CopyProvenance;
}

// ─── Node B Types ─────────────────────────────────────────────────────────────
export interface NodeBInput {
    prospect_name: string;
    prospect_title: string;
    prospect_company: string;
    original_subject: string;
    original_body: string;
    hypothesis: string;
    pain_context: string;
    days_since_send: number; // always 3
    audience_context?: string;
    tone?: string;
    voice?: string;
    formulation?: string;
    greeting_style?: string;
    sign_off?: string;
    cta_style?: string;
    constraints?: string;
    memories?: string[];
}

export interface NodeBOutput {
    subject: string;
    body: string;
    reasoning: string;
    // True when the critic's verdict could not be used, so nothing checked this draft.
    unreviewed?: boolean;
    ungrounded?: string[];
}

// ─── Node C Types ─────────────────────────────────────────────────────────────
export interface NodeCInput {
    prospect_name: string;
    prospect_title: string;
    prospect_company: string;
    original_subject: string;
    original_body: string;
    hypothesis: string;
    signal_type: string;
    audience_context?: string;
    tone?: string;
    voice?: string;
    formulation?: string;
    greeting_style?: string;
    sign_off?: string;
    cta_style?: string;
    constraints?: string;
    memories?: string[];
}

export interface NodeCOutput {
    subject: string;
    body: string;
    reasoning: string;
    // True when the critic's verdict could not be used, so nothing checked this draft.
    unreviewed?: boolean;
    ungrounded?: string[];
}

// ─── Prompt builders ──────────────────────────────────────────────────────────

function buildStyleGuidance(input: {
    tone?: string;
    voice?: string;
    formulation?: string;
    greeting_style?: string;
    sign_off?: string;
    cta_style?: string;
    constraints?: string;
}) {
    const guidance = [
        input.tone ? `Tone: ${input.tone}` : null,
        input.voice ? `Voice: ${input.voice}` : null,
        input.formulation ? `Formulation: ${input.formulation}` : null,
        input.greeting_style ? `Greeting: ${input.greeting_style}` : null,
        input.sign_off ? `Sign-off: ${input.sign_off}` : null,
        input.cta_style ? `CTA style: ${input.cta_style}` : null,
        input.constraints ? `Constraints: ${input.constraints}` : null,
    ].filter(Boolean);

    if (guidance.length === 0) {
        return "None set for this campaign. Stay concise, respectful and buyer-first.";
    }

    return guidance.join("\n");
}

// Static instructions + this team's style settings - identical across every
// lead in a campaign (style only changes when the team edits it), so this is
// sent as a cacheable system prompt rather than baked into the per-lead
// prompt: Anthropic serves repeat calls from its ephemeral prompt cache
// instead of rebilling these ~20 lines as fresh input tokens every time.
export function buildNodeASystemPrompt(input: NodeAInput): string {
    return `You write B2B cold emails that feel like they came from a brilliant peer, not a vendor.

## THE ONE RULE THAT OVERRIDES EVERYTHING
The prospect must feel, within the first sentence, that you read something *specific* they did or said — not that you scraped their job title. If you cannot be specific, do not send the email.

## SUBJECT LINE
- 2 to 5 words, lowercase, looks like an internal email
- Must reference the specific signal, not the prospect's role or company name
- No questions. No "quick question". No emojis. No first name.
- Test: would this subject line work for anyone else? If yes, rewrite it.

## BODY STRUCTURE: 4 PARTS, 60 TO 110 WORDS TOTAL
**Part 1 — The Mirror (1 sentence):** Name the exact signal. Not a paraphrase. Make them think "how did they see that?"
**Part 2 — The Hypothesis (1–2 sentences):** Your specific diagnosis of WHY they have this problem. Not what your product does — what their situation looks like from outside.
**Part 3 — The Proof Spike (1 sentence):** One single credible data point or customer result. Specific enough to be believable.
**Part 4 — The CTA (1 sentence):** Lowest possible friction. A yes/no question they can answer in 10 seconds.

## TONE
Peer-to-peer. No: "I hope this finds you well", "I came across your profile", "I'd love to", "just wanted to". No feature lists. Plain language.

${COLD_EMAIL_RULES}

${HUMAN_VOICE_RULES}

${TONE_BY_READER}

## STYLE SETTINGS
${buildStyleGuidance(input)}`;
}

export function buildNodeAPrompt(input: NodeAInput, context?: CopyContext | null): string {
    return `## AVOID TOPICS
Do not reference or imply: ${input.avoid_topics.join(", ") || "none specified"}

## INPUT
Prospect: ${input.prospect_name}, ${input.prospect_title} at ${input.prospect_company}
Signal: ${input.extracted_signal}
Pain context: ${input.pain_context}
Timing: ${input.outreach_timing}
Hypothesis: ${input.hypothesis}
Sender: ${input.sender_name} <${input.sender_email}>

${input.campaign_brief ? `## CAMPAIGN BRIEF
The landing page this email leads to makes this case. Keep the email consistent with it: the same problem, the same promise. Add no claims beyond it.
${input.campaign_brief}

` : ""}${renderAudienceSection(input.audience_context)}## KNOWLEDGE_CONTEXT (TOON FORMAT)
${input.knowledge_context || "None available."}

## OUTPUT REQUIREMENTS
- Include the greeting style and sign-off if provided in STYLE SETTINGS.
- Honor the CTA style guidance (direct vs soft, link-first vs question-first).

## OUTPUT FORMAT
Respond ONLY with valid JSON in this exact structure:
{
  "subject": "...",
  "body": "...",
  "internal_notes": "..."
}

## LESSONS LEARNED (FEEDBACK LOOP)
${input.memories?.join("\n") || "No specific team patterns recorded yet."}${renderCopyContext(context)}`;
}

export function buildCritiquePrompt(input: any, draft: any): string {
    return `You are a Senior Copy Editor reviewing a cold email.
    
    ## DRAFT
    Subject: ${draft.subject}
    Body: ${draft.body}

    ## SITUATION AND CONTEXT (compact key:value form)
${TOON.serializeTabular(input)}
    
    ## CRITIQUE CRITERIA
    1. Generic Vendor Tone: Does it sound like "I want to sell you X"? (Must be peer-to-peer)
    2. Specificity: Is the first sentence truly specific to their signal?
    3. Length: Is it bloated? (Target < 100 words)
    4. Friction: Is the CTA too aggressive? (Must be low-friction)
    5. Hallucination: Does it mention things NOT in the situation and context above?
    6. Masking Violation: Does it contain raw emails/phones? (Tokens like [EMAIL_HASH] are OK).
${input?.audience_context ? `    7. Audience: Does it mention the prospect's country, region, nationality, religion or culture when the signal does not, stereotype them, or name or hint at a personality type or profiling? (Must not.)
    ` : ""}
    8. Sounds like AI: em dashes, stock words (delve, leverage, seamless...), "not X, it's Y" reframes, filler transitions or assistant chatter. (Must not.)
    ${aiTellsForCritic(`${draft?.subject ?? ""}\n\n${draft?.body ?? ""}`).replace(/\n/g, "\n    ")}${typeof input?.campaign_brief === "string" && input.campaign_brief.includes(ANGLE_MARKER) ? `\n    9. ${researchCriterion}` : ""}

    ## STYLE REQUIREMENTS
    ${buildStyleGuidance(input)}
    
    ## TASK
    If the email is perfect, respond ONLY with "PASS".
    If it needs improvement, explain EXACTLY why and provide a corrected version.
    
    Respond in JSON:
    {
      "status": "PASS" | "FAIL",
      "critique": "...",
      "correction": { "subject": "...", "body": "..." }
    }`;
}

export function buildNodeBPrompt(input: NodeBInput, context?: CopyContext | null): string {
    return `You write Node B follow-ups — sent when a prospect opened the initial email but didn't reply after 3 days.

## RULES
- New subject line. Do NOT use "Re:" — this is a fresh angle.
- Never say "just following up", "circling back", "bumping this", "wanted to check in"
- Never repeat content from the original email
- New angle: address the business cost of their pain — what happens if they don't solve it in Q2/Q3
- Length: 60–80 words maximum
- End with a softer CTA — a reaction, not a commitment

## SUBJECT LINE
Different from original. Same specificity rule. Try: consequence angle or reframe.

## BODY STRUCTURE
Sentence 1: Acknowledge you reached out — briefly, without apologising
Sentences 2–3: Cost/consequence angle. What does another 90 days of this problem look like?
Sentence 4: Softer CTA — "Relevant or not?" / "Still on your radar?" / "Worth 5 minutes?"

## INPUT
Prospect: ${input.prospect_name}, ${input.prospect_title} at ${input.prospect_company}
Original subject: ${input.original_subject}
Original email:
"""
${input.original_body}
"""
Hypothesis: ${input.hypothesis}
Pain context: ${input.pain_context}

${renderAudienceSection(input.audience_context)}${FOLLOW_UP_RULES}

${HUMAN_VOICE_RULES}

## STYLE SETTINGS
${buildStyleGuidance(input)}

## OUTPUT FORMAT
Respond ONLY with valid JSON:
{
  "subject": "...",
  "body": "...",
  "reasoning": "..."
}

## LESSONS LEARNED (FEEDBACK LOOP)
${input.memories?.join("\n") || "No specific team patterns recorded yet."}${renderCopyContext(context)}`;
}

export function buildNodeCPrompt(input: NodeCInput, context?: CopyContext | null): string {
    return `You write Node C follow-ups — sent when a prospect never opened the initial email after 5 days. This is the last touchpoint. After this, silence.

## STRATEGY
Ultra-short. Pattern-interrupt subject line. One sentence body. One question.

## SUBJECT LINE OPTIONS
- A direct question: "still relevant?"
- Something disarmingly short: "wrong timing?"
- First name only: "${input.prospect_name}"
NEVER: "Following up on my previous email" — they didn't see it.

## BODY — MAX 3 SENTENCES (ideally 2)
Do NOT: reference previous emails, repeat hypothesis, explain your product, apologise for reaching out.
DO: ask one direct question about their current state; make it easy to say no.

Line 1: One sentence restating the core problem as a question about their current state.
Line 2: Permission to ignore. "If it's not relevant, no need to reply — but if it is, I'm here."

## INPUT
Prospect: ${input.prospect_name}, ${input.prospect_title} at ${input.prospect_company}
Original subject: ${input.original_subject}
Hypothesis: ${input.hypothesis}
Signal type: ${input.signal_type}

${renderAudienceSection(input.audience_context)}${FOLLOW_UP_RULES}

${HUMAN_VOICE_RULES}

## STYLE SETTINGS
${buildStyleGuidance(input)}

## OUTPUT FORMAT
Respond ONLY with valid JSON:
{
  "subject": "...",
  "body": "...",
  "reasoning": "..."
}

## LESSONS LEARNED (FEEDBACK LOOP)
${input.memories?.join("\n") || "No specific team patterns recorded yet."}${renderCopyContext(context)}`;
}

// ─── Parser ───────────────────────────────────────────────────────────────────

function parseJsonResponse<T>(raw: string): T {
    // Strip markdown code fences if present
    const cleaned = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
    return JSON.parse(cleaned) as T;
}

type CritiqueVerdict = { status?: string; critique?: string; correction?: { subject?: string; body?: string } };

const UNREVIEWED_NOTE = "[UNREVIEWED]: the critic's answer could not be used, so this draft was not checked.";

// The critic's verdict, or null when its answer is not valid JSON. A null is logged (with the
// parse error, never the draft) so a broken critic shows up instead of passing drafts silently.
function readCritique(raw: string, label: string): CritiqueVerdict | null {
    try {
        return parseJsonResponse<CritiqueVerdict>(raw);
    } catch (error) {
        console.warn(`[Critique] ${label}: the critic's answer could not be read; the draft is marked unreviewed`, {
            error: error instanceof Error ? error.message : String(error),
        });
        return null;
    }
}

// Same contract as readCritique, for the rubric critic's reply.
function readRubricCritique(raw: string, label: string, rubric: Rubric): CritiqueVerdict | null {
    try {
        return readRubricVerdict(parseJsonResponse<unknown>(raw), rubric);
    } catch (error) {
        console.warn(`[Critique] ${label}: the rubric critic's answer could not be used; the draft is marked unreviewed`, {
            error: error instanceof Error ? error.message : String(error),
        });
        return null;
    }
}

// One critique call per draft: scored against the private rubric when COPY_RUBRIC_DIR is set,
// the standard critique otherwise.
async function critiqueDraft(input: any, draft: { subject: string; body: string }, teamId: string, label: string, rubric: Rubric | null = loadCriticRubric()): Promise<CritiqueVerdict | null> {
    const prompt = rubric ? buildRubricCritiquePrompt(input, draft, rubric, buildStyleGuidance(input)) : buildCritiquePrompt(input, draft);
    const raw = await aiService.askAI(prompt, teamId, { taskType: "CRITIQUE", surface: "EMAIL", expectsJson: true, disableGuardrails: true, teamVoice: "email" });
    return rubric ? readRubricCritique(raw, label, rubric) : readCritique(raw, label);
}

// A usable correction needs both fields; anything else leaves the original draft unchecked.
function usableCorrection(verdict: CritiqueVerdict | null): { subject: string; body: string } | null {
    const correction = verdict?.status === "FAIL" ? verdict.correction : undefined;
    return correction?.subject && correction?.body ? { subject: correction.subject, body: correction.body } : null;
}

// The critic's rewrite is model output that no guardrail has seen (JSON answers skip them), and
// a rewrite is where an invented statistic or a guarantee can slip in. Numbers must already
// appear in the input or the original draft; certainty words are softened. Null when nothing
// usable is left, so the caller keeps the original draft and marks it unreviewed.
function guardCorrection(
    correction: { subject: string; body: string } | null,
    input: unknown,
    draft: { subject: string; body: string },
    label: string,
): { subject: string; body: string } | null {
    if (!correction) return null;
    const options = { sourceContext: [JSON.stringify(input), draft.subject, draft.body].join("\n"), strictGrounding: true };
    const subject = enforceMultilineGuardrails(correction.subject, options);
    const body = enforceMultilineGuardrails(correction.body, options);
    const codes = [...new Set([...subject.issues, ...body.issues].map((issue) => issue.code))];
    if (codes.length > 0) console.warn(`[Guardrails] ${label}: the critic's rewrite was adjusted`, { issues: codes });
    if (!body.text) return null;
    return { subject: subject.text || draft.subject, body: body.text };
}

function withGrounding<T extends { subject?: string; body?: string }>(input: unknown, out: T): T & { ungrounded?: string[] } {
    const ungrounded = findUngroundedClaims(input, out);
    if (ungrounded.length === 0) return out;
    console.warn("[Guardrails] The draft states claims that are not in its input; it needs a person's review", { issues: ungrounded });
    return { ...out, ungrounded };
}

function enforceInputBudget(label: string, input: unknown, maxChars: number) {
    const serialized = JSON.stringify(input || {});
    if (serialized.length > maxChars) {
        throw new Error(`${label} input exceeds ${maxChars} characters.`);
    }
    enforceAIPromptPolicy(serialized, {
        surface: "EMAIL",
        maxChars,
        label: `${label} input`
    });
}

function normalizeNodeAOutput(output: NodeAOutput): NodeAOutput {
    return {
        subject: clampGeneratedText(stripEmDashes(String(output.subject || "")), 160),
        body: clampGeneratedText(stripEmDashes(String(output.body || "")), 2200),
        internal_notes: clampGeneratedText(String(output.internal_notes || ""), 1200)
    };
}

function normalizeNodeBOutput(output: NodeBOutput): NodeBOutput {
    return {
        subject: clampGeneratedText(stripEmDashes(String(output.subject || "")), 160),
        body: clampGeneratedText(stripEmDashes(String(output.body || "")), 1700),
        reasoning: clampGeneratedText(String(output.reasoning || ""), 1000)
    };
}

function normalizeNodeCOutput(output: NodeCOutput): NodeCOutput {
    return {
        subject: clampGeneratedText(stripEmDashes(String(output.subject || "")), 160),
        body: clampGeneratedText(stripEmDashes(String(output.body || "")), 1200),
        reasoning: clampGeneratedText(String(output.reasoning || ""), 1000)
    };
}

// ─── Public compose functions ─────────────────────────────────────────────────

export async function composeNodeA(
    input: NodeAInput,
    teamId: string,
    campaignId?: string,
    leadId?: string,
    // The team's message checks are on: the critic reads every draft, and is asked again when its answer cannot be used.
    mustReview = false
): Promise<NodeAOutput> {
    enforceInputBudget("Node A", input, 7000);
    // 1. SELF-LEARNING: Fetch past team successes/lessons relevant to this lead's situation
    input.memories = await LearningService.getMemories(
        teamId,
        `${input.prospect_company} ${input.pain_context} ${input.hypothesis}`
    );

    if (campaignId && leadId) {
        input.knowledge_context = await knowledgeOrchestrator.getCampaignContext(campaignId, leadId);
    }
    // Added to the brief that company research may have put there; the same input can come back for another try.
    const brief = await loadCampaignBrief(campaignId, teamId);
    if (brief && !input.campaign_brief?.includes(brief)) input.campaign_brief = [input.campaign_brief, brief].filter(Boolean).join("\n\n");

    // 2. INITIAL GENERATION
    const context = await loadCopyContext("A", input as unknown as Record<string, unknown>);
    const prompt = buildNodeAPrompt(input, context);
    const raw = await aiService.askAI(prompt, teamId, { taskType: "EMAIL_DRAFT", surface: "EMAIL", expectsJson: true, disableGuardrails: true, teamVoice: "email", systemPrompt: buildNodeASystemPrompt(input) });
    const draft = parseJsonResponse<NodeAOutput>(raw);

    // 3. SELF-CHECKING & SELF-CORRECTING LOOP
    const rubric = loadCriticRubric();
    const provenance = (critique: CopyProvenance["critique"]) => buildProvenance({
        retrievalOn: retrievalEnabled(),
        briefOn: briefEnabled(),
        rubricCritic: rubric !== null,
        playbook: context?.playbook.length ?? 0,
        examples: context?.examples.length ?? 0,
        briefUsed: Boolean(input.campaign_brief),
        critique,
    });
    // Off unless JEV_SCREEN=on: a draft Jev judges clean skips the critic call.
    if (!mustReview && jevScreenEnabled() && await screenDraft(
        { title: input.prospect_title, company: input.prospect_company, signal_type: input.signal_type, signal: input.extracted_signal, pain: input.pain_context, hypothesis: input.hypothesis },
        draft,
        teamId,
        input.prospect_name,
    )) {
        return { ...withGrounding(input, normalizeNodeAOutput(draft)), provenance: provenance("screened") };
    }
    let verdict = await critiqueDraft(input, draft, teamId, "Node A", rubric);
    if (mustReview && verdict?.status !== "PASS" && !usableCorrection(verdict)) verdict = await critiqueDraft(input, draft, teamId, "Node A", rubric);
    const correction = guardCorrection(usableCorrection(verdict), input, draft, "Node A");
    if (correction) {
        console.log(`[Self-Correction] Pivot applied: ${verdict?.critique}`);
        return {
            ...withGrounding(input, normalizeNodeAOutput({
                ...draft,
                subject: correction.subject,
                body: correction.body,
                internal_notes: `${draft.internal_notes}\n\n[SELF-CORRECTION]: ${verdict?.critique}`
            })),
            provenance: provenance("corrected"),
        };
    }

    const normalized = withGrounding(input, normalizeNodeAOutput(draft));
    if (verdict?.status === "PASS") return { ...normalized, provenance: provenance("passed") };
    if (verdict) console.warn("[Critique] Node A: the critic gave no usable verdict or correction; the draft is marked unreviewed", { status: verdict.status });
    return { ...normalized, internal_notes: `${normalized.internal_notes}\n\n${UNREVIEWED_NOTE}`, unreviewed: true, provenance: provenance("unreviewed") };
}

export async function composeNodeB(
    input: NodeBInput,
    teamId: string
): Promise<NodeBOutput> {
    enforceInputBudget("Node B", input, 6500);
    // 1. SELF-LEARNING: Fetch past team successes/lessons relevant to this lead's situation
    input.memories = await LearningService.getMemories(
        teamId,
        `${input.prospect_company} ${input.pain_context} ${input.hypothesis}`
    );

    // 2. INITIAL GENERATION
    const prompt = buildNodeBPrompt(input, await loadCopyContext("B", input as unknown as Record<string, unknown>));
    const raw = await aiService.askAI(prompt, teamId, { taskType: "EMAIL_DRAFT", surface: "EMAIL", expectsJson: true, disableGuardrails: true, teamVoice: "email" });
    const draft = parseJsonResponse<NodeBOutput>(raw);

    // 3. SELF-CHECKING & SELF-CORRECTING LOOP
    const verdict = await critiqueDraft(input, draft, teamId, "Node B");
    const correction = guardCorrection(usableCorrection(verdict), input, draft, "Node B");
    if (correction) {
        console.log(`[Self-Correction: Node B] Resulted in pivot: ${verdict?.critique}`);
        return withGrounding(input, normalizeNodeBOutput({
            ...draft,
            subject: correction.subject,
            body: correction.body,
            reasoning: `${draft.reasoning}\n\n[SELF-CORRECTION]: ${verdict?.critique}`
        }));
    }

    const normalized = withGrounding(input, normalizeNodeBOutput(draft));
    if (verdict?.status === "PASS") return normalized;
    if (verdict) console.warn("[Critique] Node B: the critic gave no usable verdict or correction; the draft is marked unreviewed", { status: verdict.status });
    return { ...normalized, reasoning: `${normalized.reasoning}\n\n${UNREVIEWED_NOTE}`, unreviewed: true };
}

export async function composeNodeC(
    input: NodeCInput,
    teamId: string
): Promise<NodeCOutput> {
    enforceInputBudget("Node C", input, 6000);
    // 1. SELF-LEARNING: Fetch past team successes/lessons relevant to this lead's situation
    input.memories = await LearningService.getMemories(
        teamId,
        `${input.prospect_company} ${input.signal_type} ${input.hypothesis}`
    );

    // 2. INITIAL GENERATION
    const prompt = buildNodeCPrompt(input, await loadCopyContext("C", input as unknown as Record<string, unknown>));
    const raw = await aiService.askAI(prompt, teamId, { taskType: "EMAIL_DRAFT", surface: "EMAIL", expectsJson: true, disableGuardrails: true, teamVoice: "email" });
    const draft = parseJsonResponse<NodeCOutput>(raw);

    // 3. SELF-CHECKING & SELF-CORRECTING LOOP
    const verdict = await critiqueDraft(input, draft, teamId, "Node C");
    const correction = guardCorrection(usableCorrection(verdict), input, draft, "Node C");
    if (correction) {
        console.log(`[Self-Correction: Node C] Resulted in pivot: ${verdict?.critique}`);
        return withGrounding(input, normalizeNodeCOutput({
            ...draft,
            subject: correction.subject,
            body: correction.body,
            reasoning: `${draft.reasoning}\n\n[SELF-CORRECTION]: ${verdict?.critique}`
        }));
    }

    const normalized = withGrounding(input, normalizeNodeCOutput(draft));
    if (verdict?.status === "PASS") return normalized;
    if (verdict) console.warn("[Critique] Node C: the critic gave no usable verdict or correction; the draft is marked unreviewed", { status: verdict.status });
    return { ...normalized, reasoning: `${normalized.reasoning}\n\n${UNREVIEWED_NOTE}`, unreviewed: true };
}

// ─── Older draft path ─────────────────────────────────────────────────────────

// Off unless LEGACY_CRITIC=on. The email-worker draft has no critic; with this on, its live drafts
// get the same single critique call (and the same guarded rewrite) the composer's Node A gets.
export function legacyCriticEnabled(): boolean {
    return process.env["LEGACY_CRITIC"] === "on";
}

// What the critic and the rewrite guard may know about the prospect: the fields the draft was written
// from, not the whole Lead row. enrichedData is clipped so one large row cannot bloat the critic call.
const LEGACY_FACTS_CHARS = 3000;
function legacyCriticInput(lead: any, icp: unknown, signals?: string, goal?: string) {
    const facts = lead?.enrichedData ? TOON.serializeTabular(lead.enrichedData).slice(0, LEGACY_FACTS_CHARS) : undefined;
    return { prospect_name: lead?.fullName, prospect_title: lead?.jobTitle, prospect_company: lead?.company, facts, icp, ...(signals ? { knowledge_context: signals } : {}), ...(goal ? { campaign_brief: goal } : {}) };
}

// One critique call on a draft from the older path. Never throws: a critic that fails or answers
// badly leaves the draft as written and marks it unreviewed, as Node A does.
export async function reviewLegacyDraft(
    lead: unknown,
    icp: unknown,
    draft: { subject: string; body: string },
    teamId: string,
    // As in composeNodeA.
    mustReview = false,
    // The buyer signals the draft was written from, when it was.
    signals?: string,
    // What the campaign is for (campaignGoal).
    goal?: string,
): Promise<{ draft: { subject: string; body: string }; critique: CopyProvenance["critique"]; rubricCritic: boolean }> {
    const rubric = loadCriticRubric();
    const input = legacyCriticInput(lead, icp, signals, goal);
    if (!mustReview && jevScreenEnabled() && await screenDraft(
        { title: input.prospect_title, company: input.prospect_company, facts: input.facts },
        draft,
        teamId,
        input.prospect_name,
    )) {
        return { draft, critique: "screened", rubricCritic: false };
    }
    for (let tries = mustReview ? 2 : 1; tries > 0; tries--) {
        try {
            const verdict = await critiqueDraft(input, draft, teamId, "Legacy draft", rubric);
            const correction = guardCorrection(usableCorrection(verdict), input, draft, "Legacy draft");
            if (correction) return { draft: correction, critique: "corrected", rubricCritic: rubric !== null };
            if (verdict?.status === "PASS") return { draft, critique: "passed", rubricCritic: rubric !== null };
        } catch (error) {
            console.warn("[Critique] Legacy draft: the critic call failed", { error: error instanceof Error ? error.message : String(error) });
        }
    }
    return { draft, critique: "unreviewed", rubricCritic: rubric !== null };
}
