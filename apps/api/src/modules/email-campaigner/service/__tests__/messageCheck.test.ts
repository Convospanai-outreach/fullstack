import { beforeEach, describe, expect, it, vi } from "vitest";

const { judgeDraft, findUnique } = vi.hoisted(() => ({ judgeDraft: vi.fn(), findUnique: vi.fn() }));
vi.mock("../draftScreen", () => ({ judgeDraft }));
vi.mock("@/lib/db", () => ({ prisma: { organizationPolicy: { findUnique } } }));

import { legacyProvenance, type CopyProvenance } from "../copyProvenance";
import { checkMessage, hasPlaceholder, holdReason, leadFacts, messageChecksOn, nodeAFacts } from "../messageCheck";

const body = "Hi Asha, saw that Acme opened a second plant in Pune last month. Teams at that point often lose track of who called which dealer. Is that something you see too?";
const fine = { inventsFact: 0.05, readsAsPitch: 0.1, hardAsk: 0.2 };
const reviewed = (critique: CopyProvenance["critique"]) => legacyProvenance(false, { critique, rubricCritic: false });
const input = (over: object = {}) => ({
    draft: { subject: "second plant", body }, channel: "EMAIL" as const, prospect: { company: "Acme" }, provenance: reviewed("passed"), teamId: "t1", on: true, ...over,
});

beforeEach(() => {
    vi.clearAllMocks();
    judgeDraft.mockResolvedValue(fine);
});

describe("checkMessage", () => {
    it("says send when the editor read it and the second check finds nothing, and keeps how sure it was", async () => {
        expect(await checkMessage(input())).toEqual({ v: 1, verdict: "SEND", reasons: [], sure: { inventsFact: 5, readsAsPitch: 10, hardAsk: 20 } });
        expect(judgeDraft).toHaveBeenCalledWith({ company: "Acme" }, { subject: "second plant", body }, "t1", { timeout: 5000, retry: { maxRetries: 2 } }, undefined);
    });

    it("tells the second check the lead's name, so it can be masked", async () => {
        await checkMessage(input({ name: "Asha Rao" }));
        expect(judgeDraft.mock.calls[0]![4]).toBe("Asha Rao");
    });

    it.each([
        ["INVENTS_FACT", { inventsFact: 0.31 }, { inventsFact: 0.3 }],
        ["READS_AS_PITCH", { readsAsPitch: 0.7 }, { readsAsPitch: 0.69 }],
        ["ASKS_TOO_MUCH", { hardAsk: 0.7 }, { hardAsk: 0.69 }],
    ])("holds for %s from its own limit on", async (reason, over, under) => {
        judgeDraft.mockResolvedValueOnce({ ...fine, ...over });
        expect(await checkMessage(input())).toMatchObject({ verdict: "HOLD", reasons: [reason] });
        judgeDraft.mockResolvedValueOnce({ ...fine, ...under });
        expect(await checkMessage(input())).toMatchObject({ verdict: "SEND", reasons: [] });
    });

    it("holds for a number or link that is not on file, a placeholder, and an email that is too short or too long", async () => {
        expect(await checkMessage(input({ given: { note: "3 plants" }, draft: { subject: "s", body: `${body} We cut that by 40%.` } }))).toMatchObject({ verdict: "HOLD", reasons: ["MADE_UP_NUMBER"] });
        expect(await checkMessage(input({ draft: { subject: "hi {{company}}", body } }))).toMatchObject({ verdict: "HOLD", reasons: ["PLACEHOLDER"] });
        const words = (n: number) => ({ subject: "s", body: Array(n).fill("word").join(" ") });
        expect((await checkMessage(input({ draft: words(14) }))).reasons).toEqual(["LENGTH"]);
        expect((await checkMessage(input({ draft: words(15) }))).reasons).toEqual([]);
        expect((await checkMessage(input({ draft: words(200) }))).reasons).toEqual([]);
        expect((await checkMessage(input({ draft: words(201) }))).reasons).toEqual(["LENGTH"]);
    });

    it("leaves a number alone that the writer was given", async () => {
        expect((await checkMessage(input({ given: { note: "cut it by 40%" }, draft: { subject: "s", body: `${body} We cut that by 40%.` } }))).reasons).toEqual([]);
    });

    it.each(["B2B sales", "D2C brands", "the Q1 plan", "a G2 review", "24/7 cover"])("does not take the digits in %s for a claim", async (words) => {
        expect((await checkMessage(input({ given: { note: "none" }, draft: { subject: "s", body: `${body} You know ${words}.` } }))).reasons).toEqual([]);
    });

    it("does not take digits in our own row ids and row dates for a number on file", async () => {
        const given = { lead: { id: "clx43ab", campaignId: "43", createdAt: new Date("2026-12-22T09:43:00Z"), enrichedData: { founded: "1998-05-04", campaign: 12 } } };
        const says = async (claim: string) => (await checkMessage(input({ given, draft: { subject: "s", body: `${body} ${claim}` } }))).reasons;
        expect(await says("We cut that by 43%.")).toEqual(["MADE_UP_NUMBER"]);
        expect(await says("You ran 12 campaigns since 1998.")).toEqual([]);
    });

    it("counts words in a language written without spaces, and not the code of a special character", async () => {
        const japanese = "御社の新しい工場のニュースを拝見しました。担当者がどの販売店に連絡したか分からなくなることはありませんか。よろしければ教えてください。";
        expect((await checkMessage(input({ draft: { subject: "s", body: japanese } }))).reasons).toEqual([]);
        expect((await checkMessage(input({ draft: { subject: "s", body: Array(14).fill("word").join("&nbsp;") } }))).reasons).toEqual(["LENGTH"]);
    });

    it("counts the words a reader sees, not HTML, and has no word limit for LinkedIn, which has its own", async () => {
        const html = `<p style="margin: 0 0 1em 0">${Array(14).fill("word").join("</p> <p>")}</p>`;
        expect((await checkMessage(input({ draft: { subject: "s", body: html } }))).reasons).toEqual(["LENGTH"]);
        expect((await checkMessage(input({ draft: { body: "Hi Asha, saw the new plant." }, channel: "CONNECT" }))).reasons).toEqual([]);
    });

    it.each(["unreviewed", "screened"] as const)("with the switch on, a message the editor did not read (%s) is held", async (critique) => {
        expect(await checkMessage(input({ provenance: reviewed(critique) }))).toMatchObject({ verdict: "HOLD", reasons: ["NO_EDITOR"] });
    });

    it("with the switch on, a message nothing is known about is held", async () => {
        expect((await checkMessage(input({ provenance: undefined }))).reasons).toEqual(["NO_EDITOR"]);
    });

    it("silently, only an editor that ran and failed counts, not one that was never asked", async () => {
        expect((await checkMessage(input({ on: false, provenance: legacyProvenance(true) }))).verdict).toBe("SEND");
        expect((await checkMessage(input({ on: false, provenance: reviewed("screened") }))).verdict).toBe("SEND");
        expect((await checkMessage(input({ on: false, provenance: reviewed("unreviewed") }))).reasons).toEqual(["NO_EDITOR"]);
    });

    it("lets the second check be asked again only with the switch on, and never takes silence for a yes", async () => {
        judgeDraft.mockRejectedValue(new Error("timeout"));
        expect(await checkMessage(input())).toEqual({ v: 1, verdict: "NO_ANSWER", reasons: ["NO_ANSWER"] });
        expect(judgeDraft.mock.calls.at(-1)![3]).toEqual({ timeout: 5000, retry: { maxRetries: 2 } });
        expect((await checkMessage(input({ on: false }))).verdict).toBe("NO_ANSWER");
        expect(judgeDraft.mock.calls.at(-1)![3]).toEqual({ timeout: 5000, retry: { maxRetries: 0 } });
    });

    it("still says hold when something is wrong and the second check does not answer", async () => {
        judgeDraft.mockRejectedValue(new Error("no key"));
        expect(await checkMessage(input({ given: {}, draft: { subject: "s", body: `${body} See https://acme.example/book` } }))).toEqual({ v: 1, verdict: "HOLD", reasons: ["MADE_UP_NUMBER", "NO_ANSWER"] });
    });

    it("uses the answer a saved draft already has instead of asking again", async () => {
        const provenance = { ...reviewed("passed"), check: { v: 1 as const, verdict: "HOLD" as const, reasons: ["READS_AS_PITCH" as const], sure: { inventsFact: 0, readsAsPitch: 80, hardAsk: 0 } } };
        expect(await checkMessage(input({ provenance }))).toEqual(provenance.check);
        expect(judgeDraft).not.toHaveBeenCalled();
    });

    it("keeps a made-up number found when the draft was written, though a saved draft comes without its facts", async () => {
        const provenance = { ...reviewed("passed"), check: { v: 1 as const, verdict: "HOLD" as const, reasons: ["MADE_UP_NUMBER" as const], sure: { inventsFact: 0, readsAsPitch: 0, hardAsk: 0 } } };
        expect(await checkMessage(input({ provenance }))).toMatchObject({ verdict: "HOLD", reasons: ["MADE_UP_NUMBER"] });
        // With the facts at hand, what they say now counts: the number may have been filled in since.
        expect(await checkMessage(input({ provenance, given: { note: "3 plants" } }))).toMatchObject({ verdict: "SEND", reasons: [] });
    });
});

describe("holdReason", () => {
    it("tells a person what to look for", () => {
        expect(holdReason({ v: 1, verdict: "HOLD", reasons: ["INVENTS_FACT", "ASKS_TOO_MUCH"], sure: { inventsFact: 62, readsAsPitch: 3, hardAsk: 75 } }))
            .toBe("It may state a fact about them that we do not know (62% sure). It asks too much of the reader (75% sure).");
        expect(holdReason({ v: 1, verdict: "NO_ANSWER", reasons: ["NO_ANSWER"] })).toBe("The second AI check did not answer.");
        expect(holdReason({ v: 1, verdict: "SEND", reasons: [] })).toBe("");
    });
});

describe("hasPlaceholder", () => {
    it.each(["Hi {{firstName}},", "Hi {{ first_name | there }}", "Hi [Name],", "Best, [Your Name]", "at [Company Name]", "mail [EMAIL_HASH]", "mail [EMAIL_3f9ab2c1]", "Hi [first name]", "Hi {first_name}", "Hi {firstName}", "Hi %FIRSTNAME%", "book here: [Link]", "on [Date]", "in the [Industry] world", "near [City]"])("sees %s", (text) => {
        expect(hasPlaceholder(text)).toBe(true);
    });
    it.each(["Hi Asha,", "[Webinar] Join us", "see [our company page](https://a.co)", "{ok}", "costs [approx.] 5", "up 20% this year, 5% last"])("leaves %s alone", (text) => {
        expect(hasPlaceholder(text)).toBe(false);
    });
});

describe("messageChecksOn", () => {
    it("is off for a team without a policy or without a team", async () => {
        findUnique.mockResolvedValueOnce(null);
        expect(await messageChecksOn("t1")).toBe(false);
        expect(await messageChecksOn("")).toBe(false);
        findUnique.mockResolvedValueOnce({ checksMessages: true });
        expect(await messageChecksOn("t1")).toBe(true);
        expect(findUnique).toHaveBeenLastCalledWith({ where: { organizationId: "t1" }, select: { checksMessages: true } });
    });
});

describe("what the second check is told", () => {
    it("names our own guess about the person as a guess, not a fact", () => {
        const facts = nodeAFacts({ prospect_title: "VP Sales", prospect_company: "Acme", signal_type: "LinkedIn Activity", extracted_signal: "Recent profile visit", outreach_timing: "First contact", pain_context: "Improving sales efficiency", hypothesis: "Your team is looking for automation" } as never);
        expect(facts).toMatchObject({ title: "VP Sales", company: "Acme", signal: "LinkedIn Activity: Recent profile visit", our_guess_not_confirmed: "Improving sales efficiency. Your team is looking for automation" });
        expect(Object.keys(facts)).not.toContain("hypothesis");
    });

    it("gives the lead's title, company, place and profile, clipped, and no name or contact detail", () => {
        const facts = leadFacts({ fullName: "Asha Rao", email: "a@b.co", jobTitle: "COO", company: "Acme", location: "Pune", enrichedData: { industry: "Steel", long: "x".repeat(9000) } } as never);
        expect(facts).toMatchObject({ title: "COO", company: "Acme", location: "Pune" });
        expect(facts["profile"]).toContain("Steel");
        expect(facts["profile"]!.length).toBe(3000);
        expect(JSON.stringify(facts)).not.toMatch(/Asha|a@b\.co/);
    });

    it("gives the team's own fields and tags, which the launch writer sees too", () => {
        expect(leadFacts({ customFields: { plan: "Enterprise" }, tags: ["dealer", "Pune"] })).toMatchObject({ own_fields: expect.stringContaining("Enterprise"), tags: "dealer, Pune" });
        expect(leadFacts({ customFields: null, tags: [] })).toEqual({});
    });

    it("leaves a profile out that cannot be read, instead of stopping the message", () => {
        expect(leadFacts({ company: "Acme", enrichedData: [{ a: 1 }, null] })).toEqual({ company: "Acme" });
    });
});
