import Link from "next/link";
import { ShieldCheck, CheckCircle2, ArrowLeft, ArrowRight, UserCheck, AlertTriangle, Sparkles } from "lucide-react";
import type { Metadata } from "next";

export const metadata: Metadata = {
    title: "Governed Outreach & Human Approval Queue | CraftMyFunnel Docs",
    description: "How CraftMyFunnel's review queue lets your team check, edit and approve AI-written messages before they are sent.",
    alternates: {
        canonical: "/docs/governed-outreach",
    },
    openGraph: {
        images: [{ url: "/images/brand/share-card.jpg", width: 1200, height: 630, alt: "CraftMyFunnel AI: Someone is ready to buy. Are you in the picture?" }],
        title: "Governed Outreach & Human Approval Queue Guide",
        description: "Explore the core workflow that pairs AI draft generation with human review checkpoints before mailbox dispatch.",
    },
};

export default function GovernedOutreachDocPage() {
    const jsonLd = {
        "@context": "https://schema.org",
        "@graph": [
            {
                "@type": "BreadcrumbList",
                "itemListElement": [
                    {
                        "@type": "ListItem",
                        "position": 1,
                        "name": "Home",
                        "item": "https://craftmyfunnel.live"
                    },
                    {
                        "@type": "ListItem",
                        "position": 2,
                        "name": "Documentation",
                        "item": "https://craftmyfunnel.live/docs"
                    },
                    {
                        "@type": "ListItem",
                        "position": 3,
                        "name": "Governed Outreach",
                        "item": "https://craftmyfunnel.live/docs/governed-outreach"
                    }
                ]
            },
            {
                "@type": "TechArticle",
                "headline": "Governed Outreach Workflow & Human Approval Queue Mechanics",
                "description": "Comprehensive technical guide on implementing human-in-the-loop AI review queues for B2B sales outreach.",
                "author": {
                    "@type": "Organization",
                    "name": "CraftMyFunnel"
                },
                "url": "https://craftmyfunnel.live/docs/governed-outreach"
            }
        ]
    };

    return (
        <div className="min-h-screen font-[family-name:var(--font-home)] bg-[#F3EDE4] text-[#1A1414] pt-28 pb-24 px-4 sm:px-6 lg:px-8">
            <script
                type="application/ld+json"
                dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
            />

            <div className="max-w-4xl mx-auto space-y-12">
                {/* Back navigation */}
                <Link
                    href="/docs"
                    className="inline-flex items-center gap-2 text-xs font-semibold text-[#1A1414]/65 hover:text-[#5C1A2B] transition-colors"
                >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to Documentation Hub
                </Link>

                {/* Article Header */}
                <div className="space-y-4 border-b border-[#1A1414]/10 pb-8">
                    <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-400 text-xs font-semibold uppercase tracking-wider">
                        Core Workflow Guide
                    </div>
                    <h1 className="text-3xl sm:text-4xl font-medium text-[#1A1414] tracking-tight">
                        Governed Outreach & Human Approval Queue
                    </h1>
                    <p className="text-base sm:text-lg text-[#1A1414]/65 leading-relaxed">
                        How CraftMyFunnel combines generative AI draft synthesis with a human approval step, on by default for AI-written messages, so your team can catch mistakes before they are sent.
                    </p>
                </div>

                {/* Article Body */}
                <div className="space-y-10 text-[#1A1414]/75 leading-relaxed text-sm sm:text-base">
                    {/* Section 1 */}
                    <div className="space-y-4">
                        <h2 className="text-2xl font-bold text-[#1A1414]">The Problem With Autonomous "Spray & Pray"</h2>
                        <p>
                            Traditional cold email automation tools rely on ungoverned background loops: prospect lists are uploaded, generic spintax or unconstrained LLM prompts are executed, and thousands of emails are blasted directly from connected mailboxes.
                        </p>
                        <p>
                            This legacy model leads to two catastrophic failure modes:
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
                            <div className="p-4 rounded-xl bg-red-950/20 border border-red-500/20 space-y-2">
                                <div className="font-bold text-red-400 flex items-center gap-2">
                                    <AlertTriangle className="w-4 h-4" />
                                    AI Hallucinations
                                </div>
                                <p className="text-xs text-[#1A1414]/65">
                                    LLMs invent false company facts, quote incorrect pricing, or reference competitor features, destroying deal credibility in the first touch.
                                </p>
                            </div>
                            <div className="p-4 rounded-xl bg-red-950/20 border border-red-500/20 space-y-2">
                                <div className="font-bold text-red-400 flex items-center gap-2">
                                    <AlertTriangle className="w-4 h-4" />
                                    Domain Burn
                                </div>
                                <p className="text-xs text-[#1A1414]/65">
                                    High complaint and bounce rates trigger algorithmic spam filters across Google Workspace and Microsoft 365, blacklisting sending domains.
                                </p>
                            </div>
                        </div>
                    </div>

                    {/* Section 2 */}
                    <div className="space-y-4">
                        <h2 className="text-2xl font-bold text-[#1A1414]">The Governed Outreach Lifecycle</h2>
                        <p>
                            CraftMyFunnel enforces a five-stage state machine that keeps human sales reps in control of AI-written messages sent on their behalf:
                        </p>
                        <p className="text-sm text-[#1A1414]/65">
                            Approval covers AI-written messages. Emails and WhatsApp messages you write yourself are sent without a per-message approval. A workspace can also require approval before a campaign starts; it is not asked again if the sequence is edited later.
                        </p>
                        <div className="space-y-3 pt-2">
                            {[
                                {
                                    step: "1. Intent Signal Ingestion",
                                    desc: "Prospects come from sources such as CSV files, landing page forms, and profiles you save yourself with the Chrome extension."
                                },
                                {
                                    step: "2. Contextual AI Draft Synthesis",
                                    desc: "The AI engine analyzes prospect persona, company industry, and playbook prompts to generate contextual subject lines and copy."
                                },
                                {
                                    step: "3. Human Approval Queue",
                                    desc: "Drafts wait in the approval queue. A reviewer can edit, approve, approve several at once, or reject."
                                },
                                {
                                    step: "4. Rate-Limited Dispatch",
                                    desc: "An approved draft is queued and sent from your connected mailbox, using the text you approved."
                                },
                                {
                                    step: "5. Outcome & Reply Tracking",
                                    desc: "Replies are collected from your connected mailbox, and a reply stops that lead's remaining sequence steps."
                                }
                            ].map((s, i) => (
                                <div key={i} className="p-4 rounded-xl bg-white border border-[#1A1414]/10 flex items-start gap-4">
                                    <div className="w-7 h-7 rounded-lg bg-blue-500/10 text-blue-400 flex items-center justify-center font-bold text-xs shrink-0 mt-0.5">
                                        {i + 1}
                                    </div>
                                    <div>
                                        <div className="font-bold text-[#1A1414] text-sm">{s.step}</div>
                                        <div className="text-xs text-[#1A1414]/65 mt-1">{s.desc}</div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Section 3 */}
                    <div className="space-y-4">
                        <h2 className="text-2xl font-bold text-[#1A1414]">Key Features of the Approval Interface</h2>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div className="p-5 rounded-xl bg-white border border-[#1A1414]/10 space-y-2">
                                <div className="font-bold text-[#1A1414] flex items-center gap-2">
                                    <CheckCircle2 className="w-4 h-4 text-[#5C1A2B]" />
                                    One-Click Batch Approvals
                                </div>
                                <p className="text-xs text-[#1A1414]/65">
                                    Select several drafts in the queue and approve or reject them together.
                                </p>
                            </div>
                            <div className="p-5 rounded-xl bg-white border border-[#1A1414]/10 space-y-2">
                                <div className="font-bold text-[#1A1414] flex items-center gap-2">
                                    <CheckCircle2 className="w-4 h-4 text-[#5C1A2B]" />
                                    Inline Dynamic Editing
                                </div>
                                <p className="text-xs text-[#1A1414]/65">
                                    Change the subject or message in the queue, then approve. The edited text is what gets sent.
                                </p>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Footer Navigation */}
                <div className="border-t border-[#1A1414]/10 pt-8 flex items-center justify-between">
                    <Link
                        href="/docs"
                        className="text-xs font-semibold text-[#1A1414]/65 hover:text-[#5C1A2B] flex items-center gap-1.5"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        Docs Index
                    </Link>
                    <Link
                        href="/docs/deliverability-guardrails"
                        className="text-xs font-semibold text-blue-400 hover:text-blue-300 flex items-center gap-1.5"
                    >
                        Deliverability & Compliance Engine
                        <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                </div>
            </div>
        </div>
    );
}
