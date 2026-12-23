// Industries as what they are about, so "IT Services" answers "Information Technology" and "Hospitals" answers
// "Healthcare". An industry that is not in the table is unknown, never wrong. Pure: no database import.

import { hasPhrase, words } from "./titles";

// What an industry is about: the ways it is written. "Hospitals" is about both health and hospitals, so it answers
// "Healthcare", while "Healthcare" alone does not say whether it is a hospital.
const ABOUT: Record<string, string> = {
    it: "it, information technology, computer, internet, software, saas, cybersecurity",
    software: "software, saas",
    health: "health, healthcare, medical, hospital, hospitals, clinic, clinics",
    hospital: "hospital, hospitals",
    pharma: "pharma, pharmaceutical, pharmaceuticals, biotech, biotechnology, life sciences",
    finance: "financial services, finance, bfsi, nbfc, fintech, bank, banks, banking, insurance",
    banking: "bank, banks, banking",
    insurance: "insurance",
    manufacturing: "manufacturing, manufacturer, industrial, machinery, automotive",
    automotive: "automotive",
    construction: "construction",
    "real estate": "real estate, property, property development",
    retail: "retail, ecommerce, e commerce",
    telecom: "telecom, telecoms, telecommunication, telecommunications",
    education: "education, educational, school, schools, university, universities, edtech, e learning",
    logistics: "logistics, transportation, trucking, freight, shipping, warehousing",
    hospitality: "hospitality, hotel, hotels, resorts, restaurant, restaurants",
    restaurant: "restaurant, restaurants",
    energy: "energy, oil gas, oil and gas, utilities, solar",
    facility: "facility management, facilities management, facility services, facilities services",
};
const PHRASES = Object.entries(ABOUT).map(([about, written]) => [about, written.split(", ")] as const);

const readIndustry = (text: string) => {
    const said = words(text).join(" ").replace(/\bhealth care\b/g, "healthcare");
    return { said, about: PHRASES.filter(([, written]) => written.some((phrase) => hasPhrase(said, phrase))).map(([about]) => about) };
};

/** A company's industry against those the audience asks for: a miss only when we know both and they share nothing. */
export function industryFit(wanted: string[], industry: string): "match" | "miss" | "unknown" {
    const company = readIndustry(industry);
    const found = wanted.map((name) => {
        const asked = readIndustry(name);
        if (hasPhrase(asked.said, company.said) || hasPhrase(company.said, asked.said)) return "match";
        const shared = asked.about.filter((about) => company.about.includes(about)).length;
        if (shared && shared === asked.about.length) return "match";
        return shared || !asked.about.length || !company.about.length ? "unknown" : "miss";
    });
    return found.includes("match") ? "match" : found.includes("unknown") ? "unknown" : "miss";
}
