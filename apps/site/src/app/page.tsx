import HomePresidio from "@/components/marketing/home/HomePresidio";
import { NavBar } from "@/components/NavBar";
import Footer from "@/components/Footer";
import { getTestimonials } from "@/lib/testimonials";
import { INDUSTRIES, MARKET_LABEL } from "@/lib/marketing/industries";

export const metadata = {
  title: "B2B Outreach & Lead Follow-Up Software | CraftMyFunnel",
  description:
    "Manage B2B lead follow-up with buyer signals, human-approved outreach drafts, and reply tracking in one workflow. See plans or start a guided pilot with CraftMyFunnel.",
  alternates: {
    canonical: "/",
  },
  openGraph: {
    title: "B2B Outreach & Lead Follow-Up Software | CraftMyFunnel",
    description:
      "Manage B2B lead follow-up with buyer signals, human-approved outreach drafts, and reply tracking in one workflow. See plans or start a guided pilot with CraftMyFunnel.",
    url: "https://craftmyfunnel.live",
  },
  twitter: {
    title: "B2B Outreach & Lead Follow-Up Software | CraftMyFunnel",
    description:
      "Manage B2B lead follow-up with buyer signals, human-approved outreach drafts, and reply tracking in one workflow. See plans or start a guided pilot with CraftMyFunnel.",
  },
};

export default function Home() {
  const industryCards = INDUSTRIES.filter((industry) => !industry.more).map(({ slug, name, market, whyNow }) => ({
    slug,
    name,
    marketLabel: MARKET_LABEL[market],
    title: whyNow.title,
  }));

  return (
    <div className="relative min-h-screen flex flex-col bg-[#F3EDE4] text-[#1A1414]">
      <NavBar />
      <div className="flex-1 w-full relative z-10">
        <HomePresidio testimonial={getTestimonials()[0] ?? null} industryCards={industryCards} />
      </div>
      <Footer hideCTA={true} />
    </div>
  );
}
