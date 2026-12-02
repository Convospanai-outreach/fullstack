"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { APP_URL } from "../../../../config/appUrl.mjs";
import { HOME } from "./homeContent";
import { cleanImagePath, STEP_IMAGE } from "@/lib/siteImages";

// The homepage feature sections. People and companies are invented and labelled as sample data. Only what the product
// does today belongs here: check the code before adding a claim.

/** A workflow photo from the CMS (content/settings/home.json), by step number. */
function StepPhoto({ step }: { step: number }) {
  const image = HOME.workflow.steps[step]!.image;
  const desktop = cleanImagePath(image.desktop);
  if (!desktop) return null;
  const mobile = cleanImagePath(image.mobile);
  return (
    <picture className="phx-photo">
      {mobile && <source media="(max-width: 1024px)" srcSet={mobile} width={STEP_IMAGE.mobile.width} height={STEP_IMAGE.mobile.height} />}
      <img src={desktop} alt={image.alt} width={STEP_IMAGE.desktop.width} height={STEP_IMAGE.desktop.height} loading="lazy" decoding="async" />
    </picture>
  );
}

const Sample = () => <p className="phx-sample">Sample data</p>;

function Choices({ label, options, selected, onPick }: { label: string; options: string[]; selected: number; onPick: (index: number) => void }) {
  return (
    <div className="phx-choices" role="group" aria-label={label}>
      {options.map((option, i) => (
        <button key={option} type="button" aria-pressed={selected === i} onClick={() => onPick(i)}>{option}</button>
      ))}
    </div>
  );
}

const WEBSITE = /^(https?:\/\/)?([\p{L}\p{N}-]+\.)+\p{L}{2,}(\/\S*)?$/iu;

/** Takes the visitor's website to signup, which offers it in the setup step that reads it. */
export function WebsiteStart() {
  const [website, setWebsite] = useState("");
  const [error, setError] = useState("");

  function submit(event: FormEvent) {
    event.preventDefault();
    const value = website.trim();
    if (!WEBSITE.test(value)) {
      setError("Enter a website, such as yourcompany.com.");
      document.getElementById("ph-website")?.focus();
      return;
    }
    window.location.assign(`${APP_URL}/signup?website=${encodeURIComponent(value)}`);
  }

  return (
    <form className="phx-start" onSubmit={submit} noValidate>
      <label htmlFor="ph-website">Your website</label>
      <div className="ph-inputrow">
        <input id="ph-website" type="text" inputMode="url" autoComplete="url" placeholder="yourcompany.com" value={website} onChange={(e) => setWebsite(e.target.value)} aria-invalid={error ? true : undefined} aria-describedby="ph-website-status" />
        <button className="ph-btn ph-btn-yellow" type="submit">Read my website</button>
      </div>
      <span id="ph-website-status" className="phx-status" role="status" aria-live="polite">
        {error || "Create your account, then we read it and draft who you sell to and what to say. You correct it before anything is saved."}
      </span>
    </form>
  );
}

const JOBS: { step: number; title: string; text: string; panel: ReactNode }[] = [
  {
    step: 0, title: "Reads your site", text: "No long form. Your own pages become a first profile that you check and correct.",
    panel: <ul className="phx-rows"><li><strong>You sell to</strong><span>Head of Growth</span></li><li><strong>They are ready when</strong><span>A new sales leader joins</span></li><li><strong>Opening line</strong><span>“Who picks up inbound replies today?”</span></li></ul>,
  },
  {
    step: 2, title: "Ranks your leads", text: "Each lead gets a score, so you know who to write to first.",
    panel: <ul className="phx-rows"><li><span><strong>Alex Morgan</strong> Northwind Labs</span><strong>86</strong></li><li><span><strong>Priya Nair</strong> Fieldstone</span><strong>81</strong></li><li><span><strong>Dana Whitfield</strong> Harbour Supply</span><strong>64</strong></li></ul>,
  },
  {
    step: 1, title: "Writes the first draft", text: "A starting point in your voice. You change a line, or write your own.",
    panel: <p className="phx-quote"><strong>To Priya Nair</strong>Your note on pipeline reviews stayed with me. Is follow-up the slow part?</p>,
  },
  {
    step: 3, title: "Sorts every reply", text: "Each reply gets a suggested label. Keep it or change it, then choose the next step.",
    panel: <ul className="phx-rows"><li><span>“Can we talk on Thursday?”</span><strong>Interested</strong></li><li><span>“Does it work with our dispatch tool?”</span><strong>Question</strong></li><li><span>“Please do not write again.”</span><strong>Do not contact</strong></li></ul>,
  },
];

function Jobs() {
  return (
    <section className="ph-section ph-light" id="how" aria-labelledby="how-title">
      <div className="ph-wrap">
        <h2 id="how-title">Four jobs you stop doing by hand.</h2>
        <div className="ph-grid ph-grid-2">
          {JOBS.map((job) => (
            <article key={job.title} className="phx-job">
              <StepPhoto step={job.step} />
              <div className="phx-panel">{job.panel}<Sample /></div>
              <div className="phx-copy"><h3>{job.title}</h3><p>{job.text}</p></div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}

const DRAFTS = [
  { to: "Priya Nair, Fieldstone", channel: "Email", text: "Your note on pipeline reviews stayed with me. Is follow-up the slow part for your team?" },
  { to: "Alex Morgan, Northwind Labs", channel: "LinkedIn message", text: "Congratulations on the Pune office. Who looks after enquiries there?" },
  { to: "Dana Whitfield, Harbour Supply", channel: "Email", text: "You asked to hear back in December. Does Thursday still suit you?" },
];

function Approval() {
  const [decided, setDecided] = useState<Record<number, string>>({});
  const decide = (i: number, result: string) => setDecided({ ...decided, [i]: result });
  return (
    <section className="ph-section ph-teal" aria-labelledby="yes-title">
      <div className="ph-wrap phx-split">
        <div>
          <h2 id="yes-title">AI writes it. You say yes first.</h2>
          <p className="ph-lead">Read the draft, change a line, or skip it. A message nobody approves within 48 hours is held, not sent.</p>
          <p className="phx-small">On by default for AI-written emails and LinkedIn messages. Admins can turn it off for their workspace, and drafts that fail a safety check are still held.</p>
          <StepPhoto step={4} />
        </div>
        <div className="phx-stack" aria-live="polite">
          {DRAFTS.map((draft, i) => (
            <div key={draft.to} className="phx-draft">
              <p className="phx-between"><strong>{draft.to}</strong><span>{draft.channel}</span></p>
              <p>{draft.text}</p>
              {decided[i]
                ? <p className="phx-between"><strong>{decided[i]}</strong><button type="button" className="phx-link" onClick={() => decide(i, "")}>Undo</button></p>
                : <div className="phx-actions"><button type="button" className="phx-yes" onClick={() => decide(i, "Approved")}>Approve</button><button type="button" onClick={() => decide(i, "Skipped")}>Skip</button></div>}
            </div>
          ))}
          <Sample />
        </div>
      </div>
    </section>
  );
}

const CHECKS = [
  { label: "A clean draft", text: "Hi Priya, you asked about pipeline reviews. Is follow-up the slow part?", found: "Every contact and link in it is known.", result: "Ready for you" },
  { label: "A stranger’s phone", text: "Hi Priya, call Sam on 90000 11111 about pipeline reviews.", found: "90000 11111 is not the lead’s or the sender’s.", result: "Held for a person" },
  { label: "A link you do not own", text: "Hi Priya, this explains it: otherfirm.example/guide", found: "otherfirm.example does not belong to your team.", result: "Held for a person" },
];

function Guardrails() {
  const [pick, setPick] = useState(1);
  const check = CHECKS[pick]!;
  return (
    <section className="ph-section ph-light" aria-labelledby="safe-title">
      <div className="ph-wrap phx-split">
        <div>
          <h2 id="safe-title">Even with approval off, a bad draft stops here.</h2>
          <p className="ph-lead">Pick a draft and see what happens to it. If the check itself cannot run, the message is held too.</p>
          <Choices label="Sample drafts" options={CHECKS.map((c) => c.label)} selected={pick} onPick={setPick} />
        </div>
        <dl className="phx-result" aria-live="polite">
          <dt>What the AI wrote</dt><dd>{check.text}</dd>
          <dt>What the check found</dt><dd>{check.found}</dd>
          <dt>What happens</dt><dd><strong>{check.result}</strong></dd>
        </dl>
      </div>
    </section>
  );
}

const MASKED = [
  { label: "Masking on", reads: "Write to <NAME_1> at <EMAIL_1>. Asked about pipeline reviews.", draft: "Hi Priya, you asked about pipeline reviews. Is follow-up the slow part?" },
  { label: "Masking off", reads: "Write to Priya Nair at priya@fieldstone.example. Asked about pipeline reviews.", draft: "Hi Priya, you asked about pipeline reviews. Is follow-up the slow part?" },
];

function Masking() {
  const [pick, setPick] = useState(0);
  const view = MASKED[pick]!;
  return (
    <section className="ph-section ph-beige" aria-labelledby="mask-title">
      <div className="ph-wrap phx-split">
        <div>
          <h2 id="mask-title">The AI sees a placeholder. Your buyer sees their name.</h2>
          <p className="ph-lead">Personal-data masking swaps emails, Indian mobile numbers, PAN, Aadhaar and known names for placeholders before text reaches the AI model, then puts them back in your draft. If masking fails, nothing is sent to the model.</p>
          <Choices label="Masking" options={MASKED.map((m) => m.label)} selected={pick} onPick={setPick} />
          <p className="phx-small">A paid add-on, off unless your workspace has it. <a href="/pricing#paid-add-ons">See the price</a> or <a href="/contact">ask us to set it up</a>. For reply sorting, <a href="/products/covospan-edge">Covospan EDGE</a>, a separate paid add-on, can mask on a node you run.</p>
        </div>
        <div>
          <dl className="phx-result" aria-live="polite">
            <dt>Your record</dt><dd>Priya Nair, priya@fieldstone.example</dd>
            <dt>What the AI model reads</dt><dd>{view.reads}</dd>
            <dt>The draft you approve</dt><dd>{view.draft}</dd>
          </dl>
          <Sample />
        </div>
      </div>
    </section>
  );
}

const PROFILES = [
  { label: "B2B software", rows: [["Industry", "B2B software"], ["Role", "Head of Growth"], ["Size", "50 to 200 people"], ["Where", "India, United States"], ["Hook", "New in the role and asked to show pipeline"]] },
  { label: "Managed IT", rows: [["Industry", "Manufacturing"], ["Role", "IT Director"], ["Size", "200 to 1,000 people"], ["Where", "United Kingdom"], ["Hook", "Support contract up for renewal"]] },
  { label: "Clinics", rows: [["Industry", "Corporate health"], ["Role", "HR Head"], ["Size", "500+ people"], ["Where", "Mumbai, Pune"], ["Hook", "Planning next year’s employee health checks"]] },
];

function IdealCustomer() {
  const [pick, setPick] = useState(0);
  return (
    <section className="ph-section ph-light" aria-labelledby="icp-title">
      <div className="ph-wrap phx-split">
        <div>
          <h2 id="icp-title">Describe your best customer once.</h2>
          <p className="ph-lead">Answer a few questions. You get a profile with keywords, a search string and a hook, ready for campaigns.</p>
          <Choices label="Sample profiles" options={PROFILES.map((p) => p.label)} selected={pick} onPick={setPick} />
        </div>
        <div className="phx-panel" aria-live="polite">
          <ul className="phx-rows">{PROFILES[pick]!.rows.map(([name, value]) => <li key={name}><strong>{name}</strong><span>{value}</span></li>)}</ul>
          <Sample />
        </div>
      </div>
    </section>
  );
}

const ASKS = [
  { ask: "Which replies need me today?", answer: "Two replies: one from Fieldstone, one from Harbour Supply. Their names and words are hidden from me, so open them in CraftMyFunnel to read.", note: "Read only." },
  { ask: "What has happened with Priya Nair?", answer: "You gave me the name, so I found the lead. An email on 24 November, then a reply yesterday. What it says is hidden from me.", note: "Read only." },
  { ask: "What is waiting for approval?", answer: "Three messages. The oldest has been waiting since this morning.", note: "Workspace admins only. Claude cannot approve them." },
  { ask: "Save this reply to Priya as a draft.", answer: "Ready. Open your connections page to review it. It is saved after you approve, and it is not sent.", note: "Waits for your approval in the browser." },
];

function AskClaude() {
  const [pick, setPick] = useState(0);
  const ask = ASKS[pick]!;
  return (
    <section className="ph-section phx-ink" aria-labelledby="claude-title">
      <div className="ph-wrap phx-split">
        <div>
          <h2 id="claude-title">Ask Claude. Keep the names to yourself.</h2>
          <p className="ph-lead">Connect Claude, ChatGPT or any MCP app. Lead names, contact details, notes and message text stay hidden unless your admin allows them.</p>
          <Choices label="Sample questions" options={ASKS.map((a) => a.ask)} selected={pick} onPick={setPick} />
          <p className="phx-small">Every change waits for your approval in the browser. There is no tool for sending. <a href="/docs/mcp">How to connect</a></p>
        </div>
        <div className="phx-panel" aria-live="polite">
          <p className="phx-ask">{ask.ask}</p>
          <p>{ask.answer}</p>
          <p className="phx-small">{ask.note}</p>
          <Sample />
        </div>
      </div>
    </section>
  );
}

function Extension() {
  return (
    <section className="ph-section ph-light" aria-labelledby="ext-title">
      <div className="ph-wrap phx-split">
        <div>
          <h2 id="ext-title">Work from the profile you are already on.</h2>
          <p className="ph-lead">The Chrome extension opens beside a LinkedIn profile. It never sends anything: you press send.</p>
        </div>
        <ul className="phx-list">
          <li>Save the person to your workspace</li>
          <li>Prepare a message to copy</li>
          <li>Note how well they fit</li>
          <li>See the steps that are due today</li>
        </ul>
      </div>
    </section>
  );
}

export function HomeShowcase() {
  return (
    <>
      <Jobs />
      <Approval />
      <Guardrails />
      <Masking />
      <IdealCustomer />
      <AskClaude />
      <Extension />
    </>
  );
}

/** The last photo of the story, for the closing band. */
export const MeetingPhoto = () => <StepPhoto step={5} />;
