import facts from "@craftmyfunnel/ui/legal-facts.json";
import { LawyerReview } from "../../trust/LawyerReview";

export const metadata = {
  title: "Copyright and Grievances | CraftMyFunnel",
  description: "How to report copyright infringement or raise a grievance about content served by CraftMyFunnel.",
  alternates: { canonical: "/legal/copyright" },
};

const { grievanceEmail, grievanceOfficer } = facts;

function Mail({ subject }: { subject: "Complaint" | "Grievance" }) {
  return (
    <a className="text-cyan-300 underline" href={`mailto:${grievanceEmail}?subject=${subject}`}>
      {grievanceEmail}
    </a>
  );
}

const noticeItems = [
  "your physical or electronic signature, as the owner of the work or a person authorised to act for the owner",
  "the copyrighted work you say has been infringed",
  "the material you want removed, with the URL where it appears",
  "your name, address, telephone number and email address",
  "a statement that you have a good faith belief that the use is not authorised by the owner, its agent or the law",
  "a statement that the notice is accurate and, under penalty of perjury, that you are authorised to act for the owner",
];

const counterItems = [
  "your physical or electronic signature",
  "the material that was removed and the URL where it appeared",
  "a statement under penalty of perjury that you have a good faith belief it was removed by mistake or misidentification",
  "your name, address and telephone number",
  "your consent to the jurisdiction of the court for your address, and that you will accept service of process from the person who sent the notice",
];

export default function CopyrightPage() {
  return (
    <div className="min-h-screen bg-slate-950 px-6 py-12 text-slate-200">
      <article className="mx-auto max-w-4xl rounded-2xl border border-white/10 bg-slate-900/70 p-8 shadow-xl">
        <p className="text-sm font-semibold uppercase tracking-wide text-cyan-300">CraftMyFunnel</p>
        <h1 className="mt-3 text-4xl font-bold text-white">Copyright and Grievances</h1>
        <p className="mt-3 text-sm text-slate-400">
          Customers publish their own pages with CraftMyFunnel. Use this page to report one. <LawyerReview />
        </p>
        <div className="mt-8 space-y-8 text-sm leading-7 text-slate-300">
          <section>
            <h2 className="text-lg font-semibold text-white">Copyright complaints</h2>
            <p>
              Email <Mail subject="Complaint" /> with the subject line &lsquo;Complaint&rsquo; and include: <LawyerReview />
            </p>
            <ul className="list-disc pl-6">{noticeItems.map((t) => <li key={t}>{t}</li>)}</ul>
          </section>
          <section>
            <h2 className="text-lg font-semibold text-white">Counter-notice</h2>
            <p>
              If your material was removed and you believe this was a mistake, email <Mail subject="Complaint" /> with
              the subject line &lsquo;Complaint&rsquo; and include: <LawyerReview />
            </p>
            <ul className="list-disc pl-6">{counterItems.map((t) => <li key={t}>{t}</li>)}</ul>
          </section>
          <section>
            <h2 className="text-lg font-semibold text-white">Repeat infringers</h2>
            <p>We may suspend or close the account of a customer who repeatedly infringes copyright. <LawyerReview /></p>
          </section>
          <section>
            <h2 className="text-lg font-semibold text-white">Grievance Officer</h2>
            <p>Name: {grievanceOfficer}</p>
            <p>
              For any other grievance about content or the service, email <Mail subject="Grievance" /> with the subject
              line &lsquo;Grievance&rsquo;. We acknowledge a grievance within 24 hours and aim to resolve it within 15
              days. <LawyerReview />
            </p>
          </section>
        </div>
      </article>
    </div>
  );
}
