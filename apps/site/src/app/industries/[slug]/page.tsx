import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Page, PageHero, Section, Cards, Steps, Stats, Checklist, Faq, CtaBand, JsonLd, SovereignBand } from "@/components/marketing/site/kit";
import { INDUSTRIES, MARKET_LABEL, industryBySlug } from "@/lib/marketing/industries";
import { SANDBOXES } from "@/lib/marketing/sandboxes";
import { SandboxFunnel } from "@/components/marketing/site/SandboxFunnel";
import { APP_URL } from "../../../../config/appUrl.mjs";

type Props = { params: Promise<{ slug: string }> };
export const dynamicParams = false;
export function generateStaticParams() { return INDUSTRIES.map(({ slug }) => ({ slug })); }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const i = industryBySlug((await params).slug);
  if (!i) return {};
  return { title: `${i.name} | CraftMyFunnel`, description: i.lead, alternates: { canonical: `/industries/${i.slug}` } };
}

export default async function IndustryPage({ params }: Props) {
  const i = industryBySlug((await params).slug);
  if (!i) notFound();
  const others = INDUSTRIES.filter((o) => o.slug !== i.slug).slice(0, 3);
  return (
    <Page>
      <JsonLd data={{ "@context": "https://schema.org", "@type": "FAQPage", mainEntity: i.faq.map((f) => ({ "@type": "Question", name: f.q, acceptedAnswer: { "@type": "Answer", text: f.a } })) }} />
      <PageHero
        eyebrow={`${i.name} · ${MARKET_LABEL[i.market]}`}
        title={i.title}
        lead={i.lead}
        primary={{ label: "Create an account", href: `${APP_URL}/signup` }}
        secondary={{ label: "Discuss a pilot", href: "/contact" }}
      />
      {i.whyNow.stats.length > 0 && (
        <Section tone="fade" eyebrow="Why now" title={i.whyNow.title}>
          <Stats items={i.whyNow.stats} source={i.whyNow.source} />
        </Section>
      )}
      <Section tone="light" title="Where deals get stuck" lead={i.challenge}>
        <Cards items={i.situations.map(([title, body]) => ({ title, body }))} />
        <p className="ph-source">Built for: {i.buyer}</p>
      </Section>
      {SANDBOXES[i.slug] && (
        <Section tone="white" eyebrow="See it work" title={`A sample ${i.name} funnel, step by step.`}
          lead="Click through one example from first capture to a recorded meeting. We build the strategy with you and run this engine under it. Want it on your own offer first? We can prepare a tear-down before you commit.">
          <SandboxFunnel data={SANDBOXES[i.slug]!} />
          <div className="ph-actions" style={{ marginTop: 32 }}>
            <Link className="ph-btn ph-btn-yellow" href="/contact">Request a tear-down for your business</Link>
          </div>
        </Section>
      )}
      <Section tone="white" eyebrow="A first campaign" title="Start narrow. Prove it. Then widen.">
        <Steps items={i.example.map((title) => ({ title }))} />
        <p className="ph-source">Suggested pilot: {i.pilot}</p>
      </Section>
      <Section tone="navy" title="What it does, and what it doesn't.">
        <div className="ph-split">
          <div><p className="ph-label">Limits</p><p className="ph-lead">{i.limits}</p></div>
          <div><p className="ph-label">Not a fit for</p><p className="ph-lead">{i.notFit}</p>
            <Checklist items={["AI-written drafts wait for a person to review them by default", "Your team owns recipient eligibility and consent", "Activity and approvals logged"]} />
          </div>
        </div>
      </Section>
      <Section tone="light" title="Questions">
        <Faq items={i.faq} />
      </Section>
      <SovereignBand law={i.market === "india" ? "DPDP" : i.market === "us-eu" ? "GDPR" : "GDPR and DPDP"} />
      <Section tone="beige" eyebrow="Other industries" title="Explore more.">
        <Cards items={others.map((o) => ({ tag: MARKET_LABEL[o.market], title: o.name, href: `/industries/${o.slug}`, linkText: "Explore" }))} />
        <Link className="ph-link" href="/industries">All industries</Link>
      </Section>
      <CtaBand title="Pick one service. One market. One month." lead="We'll set up a focused pilot with your team and measure replies and meetings, not activity." primary={{ label: "Talk to an expert", href: "/contact" }} secondary={{ label: "See pricing", href: "/pricing" }} />
    </Page>
  );
}
