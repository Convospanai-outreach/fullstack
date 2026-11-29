import type { Metadata } from "next";
import { Page, PageHero, Section, Checklist, Steps, Faq, CtaBand } from "@/components/marketing/site/kit";

export const metadata: Metadata = {
    title: "Affiliate Program Interest | CraftMyFunnel",
    description: "The CraftMyFunnel affiliate program is not live yet. Register your interest; a person reviews every request.",
    alternates: { canonical: "/affiliates" },
};

// Interest intake only. There is no referral tracking, commission or payout system yet, so this
// page must not promise one. Requests go through the contact form (topic "affiliate").
const APPLY_HREF = "/contact?topic=affiliate";

export default function AffiliatesPage() {
    return (
        <Page>
            <PageHero
                eyebrow="Affiliates"
                title="Affiliate program. Not live yet."
                lead="We are planning a program for people who advise B2B service firms. Register your interest now. A person on our team reads every request."
                primary={{ label: "Register interest", href: APPLY_HREF }}
            />
            <Section tone="light" title="What exists today">
                <Checklist items={[
                    "An interest form. Tell us who you are and who you work with.",
                    "A human review. Someone on our team reads each request and replies by email.",
                ]} />
            </Section>
            <Section tone="light" title="Not live yet">
                <Checklist negative items={[
                    "No referral links or click tracking.",
                    "No commission rates, payouts or payout schedule.",
                    "No automatic approval. Every partner is approved by a person.",
                ]} />
            </Section>
            <Section tone="light" title="How it works">
                <Steps items={[
                    { n: "01", title: "Send your interest", body: "Use the contact form. The topic is already set to affiliate interest." },
                    { n: "02", title: "We review it", body: "A person reads your request. We may ask about your audience before we reply." },
                    { n: "03", title: "Terms come first", body: "If the program opens and it fits, you get written terms before anything starts." },
                ]} />
            </Section>
            <Section tone="light" title="Questions">
                <Faq items={[
                    { q: "What is the commission?", a: "Not decided. We will not quote a rate until the terms are written down." },
                    { q: "Can I refer people now?", a: "You can recommend us any time. Referrals are not tracked or paid yet." },
                    { q: "Does sending the form make me an affiliate?", a: "No. It registers interest. Nothing is agreed until there are written terms." },
                ]} />
            </Section>
            <CtaBand
                title="Interested?"
                lead="Tell us about your audience. Short is fine."
                primary={{ label: "Register interest", href: APPLY_HREF }}
                secondary={{ label: "Email us", href: "mailto:contact.us@craftmyfunnel.live" }}
            />
        </Page>
    );
}
