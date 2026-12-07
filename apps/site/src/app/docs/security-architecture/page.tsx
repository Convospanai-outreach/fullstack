import Link from "next/link";
import { Lock, ShieldCheck, ArrowLeft, ArrowRight, Database, RefreshCw, Key, CheckCircle2 } from "lucide-react";
import type { Metadata } from "next";

export const metadata: Metadata = {
    title: "Security & Reliability Architecture | CraftMyFunnel Docs",
    description: "How CraftMyFunnel keeps workspaces apart, what the application encrypts, and how it uses the Transactional Outbox pattern.",
    alternates: {
        canonical: "/docs/security-architecture",
    },
    openGraph: {
        images: [{ url: "/images/brand/share-card.jpg", width: 1200, height: 630, alt: "CraftMyFunnel AI: Someone is ready to buy. Are you in the picture?" }],
        title: "Security, Outbox & Blind Indexing Architecture",
        description: "Explore the database security, deterministic blind indexing, and transactional outbox patterns powering CraftMyFunnel.",
    },
};

export default function SecurityArchitectureDocPage() {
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
                        "name": "Security Architecture",
                        "item": "https://craftmyfunnel.live/docs/security-architecture"
                    }
                ]
            },
            {
                "@type": "TechArticle",
                "headline": "Security, Outbox & Blind Indexing Architecture in CraftMyFunnel",
                "description": "Technical specification of multi-tenant data isolation, Transactional Outbox relay, and HMAC-SHA256 blind indexing.",
                "author": {
                    "@type": "Organization",
                    "name": "CraftMyFunnel"
                },
                "url": "https://craftmyfunnel.live/docs/security-architecture"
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
                        Architecture Guide
                    </div>
                    <h1 className="text-3xl sm:text-4xl font-medium text-[#1A1414] tracking-tight">
                        Security & Reliability Architecture
                    </h1>
                    <p className="text-base sm:text-lg text-[#1A1414]/65 leading-relaxed">
                        How CraftMyFunnel keeps workspaces apart, what the application encrypts, and how follow-up events are recorded.
                    </p>
                </div>

                {/* Article Body */}
                <div className="space-y-10 text-[#1A1414]/75 leading-relaxed text-sm sm:text-base">
                    {/* Section 1 */}
                    <div className="space-y-4">
                        <h2 className="text-2xl font-bold text-[#1A1414]">1. Multi-Tenant Data Isolation</h2>
                        <p>
                            Records such as <code className="text-blue-300">Lead</code>, <code className="text-blue-300">Campaign</code> and <code className="text-blue-300">ConnectedMailbox</code> belong to one workspace, identified by its <code className="text-blue-300">teamId</code>.
                        </p>
                        <p>
                            Requests are scoped to a workspace on the server. A workspace chosen by the browser is checked against your membership before data is read or changed.
                        </p>
                    </div>

                    {/* Section 2 */}
                    <div className="space-y-4">
                        <h2 className="text-2xl font-bold text-[#1A1414]">2. What Is Encrypted</h2>
                        <p>
                            The application encrypts the credentials you connect, such as mailbox and WhatsApp access, before storing them.
                        </p>
                    </div>

                    {/* Section 3 */}
                    <div className="space-y-4">
                        <h2 className="text-2xl font-bold text-[#1A1414]">3. Transactional Outbox Pattern</h2>
                        <p>
                            Direct background queue dispatching in distributed systems is prone to partial-failure anomalies (database write succeeds, but message broker crashes before job enqueue).
                        </p>
                        <p>
                            For several follow-up events, CraftMyFunnel uses an atomic <strong>Transactional Outbox</strong> (<code className="text-blue-300">OutboxService</code>):
                        </p>
                        <div className="space-y-3 pt-2">
                            {[
                                {
                                    title: "Atomic Business Transaction",
                                    desc: "Domain changes and corresponding OutboxEvent records are committed inside a single ACID database transaction."
                                },
                                {
                                    title: "Optimistic Lock Worker Relay",
                                    desc: "Background relay workers poll pending outbox events using versioned lease-locks, publish events to workers, and mark status as PUBLISHED."
                                },
                                {
                                    title: "At-Least-Once Delivery & Idempotency",
                                    desc: "Consumer workers use idempotency keys so that a retried job does not repeat work already done."
                                }
                            ].map((item, i) => (
                                <div key={i} className="p-4 rounded-xl bg-white border border-[#1A1414]/10 flex items-start gap-4">
                                    <CheckCircle2 className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
                                    <div>
                                        <div className="font-bold text-[#1A1414] text-sm">{item.title}</div>
                                        <div className="text-xs text-[#1A1414]/65 mt-1">{item.desc}</div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                </div>

                {/* Footer Navigation */}
                <div className="border-t border-[#1A1414]/10 pt-8 flex items-center justify-between">
                    <Link
                        href="/docs/deliverability-guardrails"
                        className="text-xs font-semibold text-[#1A1414]/65 hover:text-[#5C1A2B] flex items-center gap-1.5"
                    >
                        <ArrowLeft className="w-3.5 h-3.5" />
                        Deliverability Guide
                    </Link>
                    <Link
                        href="/docs/api"
                        className="text-xs font-semibold text-blue-400 hover:text-blue-300 flex items-center gap-1.5"
                    >
                        REST API & Webhooks
                        <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                </div>
            </div>
        </div>
    );
}
