import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderPulseEmail, type PulseEmailData } from "./pulseEmail";
import { actionsFor, funnelFor, headlineFor, type PulseFacts, type Steps } from "./pulseRules";

const steps = (leads = 0, contacted = 0, replied = 0, meetings = 0, won = 0): Steps => ({ leads, contacted, replied, meetings, won });
const channel = (key: string, label: string, current: number, previous: number) =>
    ({ key, label, current: { leads: current }, previous: { leads: previous } }) as unknown as PulseFacts["channels"][number];

const facts = (over: Partial<PulseFacts> = {}): PulseFacts => ({
    period: { from: new Date("2026-12-13T18:30:00Z"), to: new Date("2026-12-20T18:30:00Z") },
    numbers: { current: { leads: 1064, replies: 12, meetings: 3, won: 1 }, previous: { leads: 40, replies: 12, meetings: 6, won: 0 } },
    steps: { current: steps(64, 52, 9, 3, 1), usual: steps(100, 80, 40, 20, 10) },
    channels: [], notContacted: 0, rightNow: null, missing: { undatedWins: 0, callsLogged: 0 },
    spend: { hasSpend: false, lines: [] }, sales: { period: { from: new Date(0), to: new Date(0) }, currencies: [], products: 0 },
    deals: { closed: null, stalled: null }, closedBefore: null, replyMood: [], ...over,
});
/** The same three calls getGrowthPulse makes, so the email is given exactly what the page is given. */
const pulse = (over: Partial<PulseFacts> = {}): PulseEmailData["pulse"] => {
    const all = facts(over);
    return {
        period: all.period,
        previousPeriod: { from: new Date("2026-12-06T18:30:00Z"), to: new Date("2026-12-13T18:30:00Z") },
        headline: headlineFor(all.numbers), numbers: all.numbers, funnel: funnelFor(all.steps), actions: actionsFor(all),
    };
};
const render = (over: Partial<PulseEmailData> = {}) => renderPulseEmail({ recipientName: "Priya", teamName: null, pulse: pulse(), ...over });
/** What a reader sees of the HTML. */
const seen = (html: string) => html.replace(/<title>.*?<\/title>/s, "").replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ");
const flat = (text: string) => text.replace(/\s+/g, " ");

describe("renderPulseEmail", () => {
    beforeEach(() => { vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.test/"); });

    it("says the page's own words, in the same order, in HTML and in plain text", () => {
        const { html, text } = render();
        const [action] = pulse().actions;
        const inOrder = [
            "Hello, Priya.",
            "14 Dec to 20 Dec, compared with 7 Dec to 13 Dec",
            pulse().headline,
            "Everything that happened in the week, for any lead",
            "New leads", "1,064", "up from 40",
            "Leads who replied", "12", "same as before",
            "Meetings booked", "3", "down from 6",
            "Deals won", "1", "up from 0",
            "between Contacted and Replied: 9 of 52 went on (17.3%)",
            action!.what, action!.why, "Size: about 9 meetings",
            "Growth Pulse",
            "Turn it off",
        ];
        for (const body of [seen(html), flat(text)]) {
            let from = 0;
            for (const part of inOrder) {
                const at = body.indexOf(part, from);
                expect(at, `"${part}" is missing or out of order in: ${body}`).toBeGreaterThanOrEqual(0);
                from = at + part.length;
            }
            expect(body).not.toMatch(/undefined|NaN|null|\[object/);
        }
    });

    it("links every action, the page and the setting to the app", () => {
        const { html, text } = render();
        for (const path of ["/campaigns", "/analytics/pulse", "/settings/notifications"]) {
            expect(html).toContain(`href="https://app.example.test${path}"`);
            expect(text).toContain(`https://app.example.test${path}`);
        }
    });

    it("says nothing needs to change when there is no action, and marks no step the page would not mark", () => {
        const few = render({ pulse: pulse({ steps: { current: steps(19, 10), usual: steps() } }) });
        for (const body of [seen(few.html), flat(few.text)]) {
            expect(body).toContain("Nothing needs to change this week.");
            expect(body).not.toContain("lost");
        }
        expect(few.html).not.toContain("Do this next");
    });

    it("leaves the percentage out when the page would have none", () => {
        const { text } = render({ pulse: pulse({ steps: { current: steps(20, 19, 19, 1, 1), usual: steps() } }) });
        expect(text).toContain("between Replied and Meeting booked: 1 of 19 went on.");
    });

    it("says what right now means, only when an action is about right now", () => {
        const waiting = render({ pulse: pulse({ rightNow: { repliesWaiting: 4, whatsAppWaiting: 0, olderNotContacted: 0, needsMailbox: false, meetingGoal: { goal: null, booked: 0, pace: null } } }) });
        for (const body of [seen(waiting.html), flat(waiting.text)]) {
            expect(body).toContain("Right now 4 replies are unread");
            expect(body).toContain("\"Right now\" is when this email was sent, not the week above.");
        }
        expect(render().text).not.toContain("ight now");
        const behind = pulse({ rightNow: { repliesWaiting: 0, whatsAppWaiting: 0, olderNotContacted: 0, needsMailbox: false, meetingGoal: { goal: 20, booked: 2, pace: { expected: 9, onPace: false, behindBy: 7 } } } });
        expect(render({ pulse: behind }).text).toContain("\"Right now\" is when");
    });

    it("says what right now means for stalled deals too, and words their value", () => {
        const deals = { closed: null, stalled: { count: 5, value: 12_500, withoutValue: 2, longest: [{ id: "a", name: "a", days: 20, value: 100 }] } };
        const { html, text } = render({ pulse: pulse({ deals }) });
        for (const body of [seen(html), flat(text)]) {
            expect(body).toContain("Follow up on the 5 deals that have stalled");
            expect(body).toContain("Right now 5 open deals have been in the same stage");
            expect(body).toContain("Size: 12,500 in deal value (not won yet; 2 of the 5 have no value)");
            expect(body).toContain("\"Right now\" is when this email was sent, not the week above.");
        }
    });

    it("escapes a product's name, and keeps one over several lines from breaking the plain text", () => {
        const top = [{ id: "a", name: `<b>Kit</b>\n- Buy "now"`, revenue: { current: 90_000, previous: 0 }, paidOrders: 10 }];
        const sales = { period: { from: new Date("2026-11-22T18:30:00Z"), to: new Date("2026-12-20T18:30:00Z") }, products: 2,
            currencies: [{ currency: "INR", revenue: { current: 100_000, previous: 0 }, paidOrders: { current: 10, previous: 0 }, refunded: { current: 0, previous: 0 }, top, bottom: [] }] };
        const { html, text } = render({ pulse: pulse({ sales }) });
        expect(html).not.toContain("<b>");
        expect(html.split("&lt;b&gt;Kit&lt;/b&gt; - Buy &quot;now&quot;")).toHaveLength(3); // what and why
        expect(text).toContain(`- Promote another product next to "<b>Kit</b> - Buy "now""\n`);
        expect(text).toContain("Size: 900 INR (net revenue");
    });

    it("names the team only when it is given one, and says which team the links open", () => {
        for (const body of [seen(render({ teamName: "North" }).html), flat(render({ teamName: "North" }).text)]) {
            expect(body).toContain("Team: North");
            expect(body).toContain("Links open the team you used last. If that is not North, switch to it in the workspace menu.");
        }
        expect(seen(render().html)).not.toMatch(/Team:|workspace menu/);
        expect(render({ recipientName: null }).text).toMatch(/^Hello\.\n/);
    });

    it("escapes every string that people can type", () => {
        const bad = `<img src=x onerror="alert('1')">&`;
        const { html, subject } = render({
            recipientName: bad, teamName: bad,
            pulse: pulse({ channels: [channel("linkedin", bad, 3, 30)] }),
        });
        expect(html).not.toContain("<img src=x");
        // Name; team twice; the channel in the action and in its reason.
        expect(html.split("&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;")).toHaveLength(6);
        expect(subject).not.toContain("img");
    });

    it("escapes an action's address and size too", () => {
        const [action] = pulse().actions;
        const { html } = render({ pulse: { ...pulse(), actions: [{ ...action!, href: `/x"><b>`, worth: { value: 1, unit: "leads", how: "<b>" } }] } });
        expect(html).not.toContain("<b>");
    });

    it("puts the headline's main fact in the subject, whatever the headline is, and never a name", () => {
        const subject = (current: number[], previous: number[]) => {
            const week = ([leads, replies, meetings, won]: number[]) => ({ leads: leads!, replies: replies!, meetings: meetings!, won: won! });
            return render({ teamName: "Secret team", pulse: pulse({ numbers: { current: week(current), previous: week(previous) } }) }).subject;
        };
        expect(subject([64, 0, 3, 0], [40, 0, 6, 0])).toBe("Growth Pulse: More leads came in, but fewer meetings were booked");
        expect(subject([0, 0, 0, 0], [40, 0, 6, 0])).toBe("Growth Pulse: Nothing new was recorded");
        expect(subject([4, 0, 6, 1], [4, 0, 6, 0])).toBe("Growth Pulse: New leads and meetings stayed the same, and more deals were won");
        expect(subject([4, 1, 6, 0], [4, 0, 6, 0])).toBe("Growth Pulse: New leads and meetings stayed the same, and more leads replied");
        expect(subject([4, 1, 6, 0], [4, 1, 6, 0])).toBe("Growth Pulse: The same as the week before");
    });
});
