// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Runs the shipped popup (popup.html + utils.js + popup.js) with a stand-in for the background
// worker, to check the Due tab end to end on the popup side.
const extDir = path.resolve(__dirname, "..");
const read = (file: string) => fs.readFileSync(path.join(extDir, file), "utf8");

const jane = { runId: "run-jane", name: "Jane Doe", company: "Acme", profileUrl: "https://www.linkedin.com/in/jane-doe/", action: "Send chat message", message: "Hi Jane", canDraft: true, sequence: "Outbound" };
const omar = { runId: "run-omar", name: "Omar Ali", company: "", profileUrl: "https://www.linkedin.com/in/omar-ali/", action: "Visit profile", message: "", canDraft: false, sequence: "Outbound" };

let background: Record<string, any>;
let chrome: any;
let stored: Record<string, any> = {};

async function openPopup(tabUrl: string) {
    // The popup's markup without its script tags; the scripts are run below with the stand-in.
    const markup = new DOMParser().parseFromString(read("popup.html"), "text/html");
    markup.querySelectorAll("script").forEach((script) => script.remove());
    document.body.replaceChildren(...Array.from(markup.body.childNodes).map((node) => document.importNode(node, true)));
    chrome = {
        runtime: {
            id: "ext-id-1",
            lastError: undefined,
            sendMessage: vi.fn(async (msg: any) => (typeof background[msg.type] === "function" ? background[msg.type](msg) : background[msg.type])),
        },
        storage: {
            local: {
                get: vi.fn(async (key: string) => ({ [key]: stored[key] })),
                set: vi.fn(async (values: Record<string, unknown>) => Object.assign(stored, values)),
            },
        },
        tabs: {
            query: vi.fn(async () => [{ id: 7, url: tabUrl }]),
            create: vi.fn(),
            sendMessage: vi.fn((_tabId: number, _msg: any, respond: (value: any) => void) => respond({ ok: true, inserted: false })),
        },
    };
    new Function("chrome", `${read("utils.js")}\n${read("popup.js")}`)(chrome);
    await settle();
}

const settle = async () => {
    for (let i = 0; i < 10; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const items = () => Array.from(document.querySelectorAll("#dueSteps li"));
const button = (item: Element, label: string) => Array.from(item.querySelectorAll("button")).find((el) => el.textContent === label) as HTMLButtonElement | undefined;
const activeTab = () => document.querySelector(".tab.active")?.getAttribute("data-tab");

// Extension storage starts empty in every test.
beforeEach(() => {
    stored = {};
});

describe("popup: Due tab", () => {
    beforeEach(() => {
        background = {
            CMF_GET_V1_STATE: { ok: true, settings: { workspaceUrl: "https://craftmyfunnel.live", syncToken: "token" } },
            CMF_UPDATE_ASSISTANT_STATE: { ok: true },
            CMF_CHECK_CONNECTION: { ok: true, user: { email: "me@example.com" }, team: { name: "Team A" } },
            CMF_LIST_DUE_STEPS: { ok: true, steps: [omar, jane] },
            CMF_MARK_STEP_DONE: { ok: true, sequenceResumed: true, activityLog: [] },
        };
    });

    it("opens on the Due tab with the current profile's step first", async () => {
        await openPopup("https://www.linkedin.com/in/Jane-Doe/?miniProfile=1");

        expect(document.getElementById("dueTab")?.textContent).toBe("Due (2)");
        expect(activeTab()).toBe("due");
        expect(items().map((item) => item.querySelector("strong")?.textContent)).toEqual(["Jane Doe", "Omar Ali"]);
        expect(items()[0].textContent).toContain("Hi Jane");
        expect(button(items()[0], "Put in message box")).toBeDefined();
        expect(button(items()[0], "Open profile")).toBeUndefined();
        // A step with no message offers nothing to copy or place.
        expect(button(items()[1], "Copy message")).toBeUndefined();
    });

    it("stays on the capture tab when the current page has no due step", async () => {
        await openPopup("https://www.linkedin.com/in/someone-else/");

        expect(activeTab()).toBe("prep");
        expect(document.getElementById("dueTab")?.textContent).toBe("Due (2)");
        expect(button(items()[1], "Put in message box")).toBeUndefined();
    });

    it("opens another person's profile in a new tab", async () => {
        await openPopup("https://www.linkedin.com/in/jane-doe/");

        button(items()[1], "Open profile")!.click();

        expect(chrome.tabs.create).toHaveBeenCalledWith({ url: "https://www.linkedin.com/in/omar-ali/" });
    });

    it("opens no tab for an address that is not on linkedin.com", async () => {
        background.CMF_LIST_DUE_STEPS = { ok: true, steps: [{ ...omar, profileUrl: "https://notlinkedin.com/in/omar-ali/" }] };
        await openPopup("https://www.linkedin.com/in/jane-doe/");

        button(items()[0], "Open profile")!.click();

        expect(chrome.tabs.create).not.toHaveBeenCalled();
    });

    it("hands the draft to the profile page", async () => {
        await openPopup("https://www.linkedin.com/in/jane-doe/");

        button(items()[0], "Put in message box")!.click();

        expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(7, { type: "CMF_SHOW_DRAFT", name: "Jane Doe", message: "Hi Jane" }, expect.any(Function));
        expect(document.getElementById("statusMsg")?.textContent).toContain("Click Message on the profile");
    });

    it("offers a fresh draft only for a step with a message to write", async () => {
        await openPopup("https://www.linkedin.com/in/jane-doe/");

        expect(button(items()[0], "Write a fresh draft")).toBeDefined();
        expect(button(items()[1], "Write a fresh draft")).toBeUndefined();
    });

    it("shows the fresh draft in place, and Copy and Put in message box then use it", async () => {
        background.CMF_DRAFT_STEP = { ok: true, message: "Hi Jane, a fresh note" };
        await openPopup("https://www.linkedin.com/in/jane-doe/");

        button(items()[0], "Write a fresh draft")!.click();
        await settle();

        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: "CMF_DRAFT_STEP", runId: "run-jane" });
        expect(items()[0].querySelector(".due-message")?.textContent).toBe("Hi Jane, a fresh note");
        expect(document.getElementById("statusMsg")?.textContent).toBe("Fresh draft written. Review it before you send it.");
        button(items()[0], "Put in message box")!.click();
        expect(chrome.tabs.sendMessage).toHaveBeenCalledWith(7, { type: "CMF_SHOW_DRAFT", name: "Jane Doe", message: "Hi Jane, a fresh note" }, expect.any(Function));
    });

    it("keeps the old text and says why when no draft could be written", async () => {
        background.CMF_DRAFT_STEP = { ok: false, error: "Your workspace is out of AI credits." };
        await openPopup("https://www.linkedin.com/in/jane-doe/");

        button(items()[0], "Write a fresh draft")!.click();
        await settle();

        expect(items()[0].querySelector(".due-message")?.textContent).toBe("Hi Jane");
        expect(button(items()[0], "Write a fresh draft")!.disabled).toBe(false);
        expect(document.getElementById("statusMsg")?.textContent).toBe("Your workspace is out of AI credits.");
    });

    it("marks a step done and reloads the list", async () => {
        await openPopup("https://www.linkedin.com/in/jane-doe/");
        background.CMF_MARK_STEP_DONE = () => {
            background.CMF_LIST_DUE_STEPS = { ok: true, steps: [omar] };
            return { ok: true, sequenceResumed: true, activityLog: [] };
        };

        button(items()[0], "Mark done")!.click();
        await settle();

        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: "CMF_MARK_STEP_DONE", runId: "run-jane" });
        expect(items()).toHaveLength(1);
        expect(document.getElementById("dueTab")?.textContent).toBe("Due (1)");
        expect(document.getElementById("statusMsg")?.textContent).toBe("Marked done. The sequence moves on to its next step.");
    });

    it("says why the list is empty when the extension is not connected", async () => {
        background.CMF_LIST_DUE_STEPS = { ok: false, error: "Connect CraftMyFunnel in Settings to see your due steps." };
        await openPopup("https://www.linkedin.com/in/jane-doe/");

        expect(items()).toHaveLength(0);
        expect(document.getElementById("dueStepsHint")?.textContent).toBe("Connect CraftMyFunnel in Settings to see your due steps.");
        expect(document.getElementById("dueTab")?.textContent).toBe("Due");
    });
});

describe("popup: connecting to CraftMyFunnel", () => {
    const inDays = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    const withSettings = (settings: Record<string, any>) => {
        background = {
            CMF_GET_V1_STATE: { ok: true, settings },
            CMF_UPDATE_ASSISTANT_STATE: { ok: true },
            CMF_CHECK_CONNECTION: { ok: false, error: "Not connected." },
            CMF_LIST_DUE_STEPS: { ok: true, steps: [] },
        };
    };
    const connectButton = () => document.getElementById("connectWorkspace") as HTMLButtonElement;
    const detail = () => document.getElementById("connectionDetail")?.textContent;

    it("offers Connect and opens the connect page for this extension", async () => {
        withSettings({ workspaceUrl: "", syncToken: "" });
        await openPopup("https://www.linkedin.com/in/jane-doe/");

        expect(connectButton().textContent).toBe("Connect to CraftMyFunnel");
        expect(detail()).toContain("Not connected yet");
        connectButton().click();

        expect(chrome.tabs.create).toHaveBeenCalledWith({ url: "https://app.craftmyfunnel.live/extension/connect?ext=ext-id-1" });
    });

    it("opens the connect page on the app host when the www address was saved", async () => {
        withSettings({ workspaceUrl: "https://www.craftmyfunnel.live/", syncToken: "" });
        await openPopup("https://www.linkedin.com/in/jane-doe/");

        connectButton().click();

        expect(chrome.tabs.create).toHaveBeenCalledWith({ url: "https://app.craftmyfunnel.live/extension/connect?ext=ext-id-1" });
    });

    it("shows the connected team and until when the connection is valid", async () => {
        withSettings({ workspaceUrl: "https://craftmyfunnel.live", syncToken: "token", team: { id: "t1", name: "Team A" }, syncTokenExpiresAt: inDays(30) });
        await openPopup("https://www.linkedin.com/in/jane-doe/");

        expect(connectButton().textContent).toBe("Connect to CraftMyFunnel");
        expect(detail()).toContain('Connected to the team "Team A". Valid until');
    });

    it("offers Reconnect when the connection is about to run out or has run out", async () => {
        withSettings({ workspaceUrl: "https://craftmyfunnel.live", syncToken: "token", syncTokenExpiresAt: inDays(2) });
        await openPopup("https://www.linkedin.com/in/jane-doe/");
        expect(connectButton().textContent).toBe("Reconnect to CraftMyFunnel");

        withSettings({ workspaceUrl: "https://craftmyfunnel.live", syncToken: "token", syncTokenExpiresAt: inDays(-1) });
        await openPopup("https://www.linkedin.com/in/jane-doe/");
        expect(connectButton().textContent).toBe("Reconnect to CraftMyFunnel");
        expect(detail()).toContain("expired");
    });

    it("offers Reconnect when the workspace refused the sync token", async () => {
        withSettings({ workspaceUrl: "https://craftmyfunnel.live", syncToken: "token", needsReconnect: true });
        await openPopup("https://www.linkedin.com/in/jane-doe/");

        expect(connectButton().textContent).toBe("Reconnect to CraftMyFunnel");
        expect(detail()).toContain("Click Reconnect");
    });

    it("keeps the manual fields under Advanced and has no extension key field", async () => {
        withSettings({ workspaceUrl: "", syncToken: "" });
        await openPopup("https://www.linkedin.com/in/jane-doe/");

        expect(document.getElementById("extensionKey")).toBeNull();
        const advanced = document.getElementById("syncToken")?.closest("details");
        expect(advanced?.querySelector("summary")?.textContent).toBe("Advanced: connect manually");
        expect(advanced?.contains(document.getElementById("workspaceUrl"))).toBe(true);
        expect(advanced?.open).toBe(false);
    });

    it("shows a waiting capture as sending once connected", async () => {
        withSettings({ workspaceUrl: "", syncToken: "" });
        background.CMF_GET_V1_STATE.savedLead = { name: "Jane", status: "pending_sync" };
        await openPopup("https://www.linkedin.com/in/jane-doe/");

        expect(document.getElementById("saveBadge")?.textContent).toBe("Sends when connected");
    });

    it("drops the saved text's missing-field warning once a fresh draft replaces it", async () => {
        background.CMF_LIST_DUE_STEPS = { ok: true, steps: [{ ...jane, message: "Hi {{firstName}}", missingFields: ["firstName"] }] };
        background.CMF_DRAFT_STEP = { ok: true, message: "Hi Jane, good to meet you" };
        await openPopup("https://www.linkedin.com/in/jane-doe/");
        expect(items()[0].textContent).toContain("No value for firstName");

        button(items()[0], "Write a fresh draft")!.click();
        await settle();

        expect(items()[0].textContent).toContain("Hi Jane, good to meet you");
        expect(items()[0].textContent).not.toContain("No value for");
    });
});

describe("popup: the assisted queue", () => {
    const counts = { invites: 4, accepted: 2, replies: 1 };
    const followUp = { ...jane, leadId: "lead-jane", invitedAt: "2026-12-01T10:00:00.000Z" };
    let writeText: ReturnType<typeof vi.fn>;

    beforeEach(() => {
        stored = {};
        writeText = vi.fn(async () => {});
        Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
        background = {
            CMF_GET_V1_STATE: { ok: true, settings: { workspaceUrl: "https://craftmyfunnel.live", syncToken: "token" } },
            CMF_UPDATE_ASSISTANT_STATE: { ok: true },
            CMF_CHECK_CONNECTION: { ok: true, user: { email: "me@example.com" }, team: { name: "Team A" } },
            CMF_LIST_DUE_STEPS: { ok: true, steps: [followUp], queue: { weeklyInviteCap: 50, heldBack: 3, week: counts, month: counts } },
            CMF_LINKEDIN_EVENT: { ok: true },
            CMF_SET_WEEKLY_CAP: { ok: true },
        };
    });

    const sent = (type: string) => chrome.runtime.sendMessage.mock.calls.map((call: any[]) => call[0]).filter((msg: any) => msg.type === type);

    it("shows the counts, what is held back and the weekly limit", async () => {
        await openPopup("https://www.linkedin.com/in/someone-else/");

        expect(document.getElementById("queueSummary")?.textContent).toContain("Last 7 days: 4 invitations, 2 accepted, 1 replies");
        expect(document.getElementById("queueSummary")?.textContent).toContain("3 more invitations are held for later.");
        const cap = document.getElementById("weeklyCap") as HTMLInputElement;
        expect(cap.value).toBe("50");

        cap.value = "30";
        cap.dispatchEvent(new Event("change"));
        await settle();

        expect(sent("CMF_SET_WEEKLY_CAP")).toEqual([{ type: "CMF_SET_WEEKLY_CAP", weeklyInviteCap: 30 }]);
    });

    it("copies the message and leaves it for the page before opening the profile", async () => {
        await openPopup("https://www.linkedin.com/in/someone-else/");

        button(items()[0], "Open + copy")!.click();
        await settle();

        expect(writeText).toHaveBeenCalledWith("Hi Jane");
        expect(stored.cmfPendingDraft).toMatchObject({ handle: "jane-doe", name: "Jane Doe", message: "Hi Jane" });
        expect(chrome.tabs.create).toHaveBeenCalledWith({ url: jane.profileUrl });
    });

    it("keeps a fresh draft for the next time the popup opens", async () => {
        stored.cmfStepDrafts = { "run-jane": "A newer draft" };

        await openPopup("https://www.linkedin.com/in/someone-else/");

        expect(items()[0].textContent).toContain("A newer draft");
    });

    it("forgets drafts of steps that are no longer due", async () => {
        stored.cmfStepDrafts = { "run-jane": "A newer draft", "run-gone": "Text for someone else" };

        await openPopup("https://www.linkedin.com/in/someone-else/");

        expect(stored.cmfStepDrafts).toEqual({ "run-jane": "A newer draft" });
    });

    it.each([
        { heldBack: 1, heldRunIds: ["run-gone"], truncated: false },
        { heldBack: 0, heldRunIds: [], truncated: true },
    ])("keeps the draft of a step that is waiting but not listed: %o", async (queue) => {
        stored.cmfStepDrafts = { "run-gone": "Still waiting" };
        background.CMF_LIST_DUE_STEPS = { ok: true, steps: [followUp], queue: { weeklyInviteCap: 50, week: counts, month: counts, ...queue } };

        await openPopup("https://www.linkedin.com/in/someone-else/");

        expect(stored.cmfStepDrafts).toEqual({ "run-gone": "Still waiting" });
    });

    it("records that an invitation was accepted", async () => {
        await openPopup("https://www.linkedin.com/in/jane-doe/");
        expect(items()[0].textContent).toContain("Send this only once they have accepted.");

        button(items()[0], "Accepted")!.click();
        await settle();

        expect(sent("CMF_LINKEDIN_EVENT")).toEqual([{ type: "CMF_LINKEDIN_EVENT", leadId: "lead-jane", event: "accepted" }]);
    });

    it("asks twice before marking someone do not contact", async () => {
        await openPopup("https://www.linkedin.com/in/jane-doe/");

        button(items()[0], "Asked me to stop")!.click();
        await settle();
        expect(sent("CMF_LINKEDIN_EVENT")).toEqual([]);

        button(items()[0], "Confirm: do not contact")!.click();
        await settle();
        expect(sent("CMF_LINKEDIN_EVENT")).toEqual([{ type: "CMF_LINKEDIN_EVENT", leadId: "lead-jane", event: "stop" }]);
    });
});

describe("popup: people recently contacted", () => {
    const invited = { leadId: "lead-omar", name: "Omar Ali", company: "Beta", profileUrl: "https://www.linkedin.com/in/omar-ali", kind: "invite", contactedAt: "2026-12-10T09:00:00.000Z", canAccept: true };
    const messaged = { ...invited, leadId: "lead-ann", name: "Ann Lee", profileUrl: "https://www.linkedin.com/in/ann-lee", kind: "message", canAccept: false };
    const waiting = { ...invited, leadId: "lead-jane", name: "Jane Doe" };
    const contacts = () => Array.from(document.querySelectorAll("#recentContacts li"));
    const wrap = () => document.getElementById("recentWrap") as HTMLDetailsElement;

    beforeEach(() => {
        Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => {}) }, configurable: true });
        background = {
            CMF_GET_V1_STATE: { ok: true, settings: { workspaceUrl: "https://craftmyfunnel.live", syncToken: "token" } },
            CMF_UPDATE_ASSISTANT_STATE: { ok: true },
            CMF_CHECK_CONNECTION: { ok: true, user: { email: "me@example.com" }, team: { name: "Team A" } },
            CMF_LIST_DUE_STEPS: { ok: true, steps: [{ ...jane, leadId: "lead-jane" }], recent: [messaged, invited, waiting] },
            CMF_LINKEDIN_EVENT: { ok: true },
        };
    });

    it("lists them closed, without anyone who already has a step card", async () => {
        await openPopup("https://www.linkedin.com/in/someone-else/");

        expect(wrap().classList.contains("hidden")).toBe(false);
        expect(wrap().open).toBe(false);
        expect(document.getElementById("recentSummary")?.textContent).toBe("Recently contacted (2)");
        expect(contacts().map((item) => item.querySelector("strong")?.textContent)).toEqual(["Ann Lee", "Omar Ali"]);
        expect(button(contacts()[0], "Accepted")).toBeUndefined();
        expect(activeTab()).not.toBe("due");
    });

    it("opens on the person whose profile is in the tab and logs that they accepted", async () => {
        await openPopup("https://www.linkedin.com/in/omar-ali/");

        expect(activeTab()).toBe("due");
        expect(wrap().open).toBe(true);
        expect(contacts()[0].textContent).toContain("Omar Ali");
        expect(button(contacts()[0], "Open profile")).toBeUndefined();

        button(contacts()[0], "Accepted")!.click();
        await settle();

        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: "CMF_LINKEDIN_EVENT", leadId: "lead-omar", event: "accepted" });
    });

    it("asks twice before marking someone do not contact", async () => {
        await openPopup("https://www.linkedin.com/in/someone-else/");
        const events = () => chrome.runtime.sendMessage.mock.calls.filter((call: any[]) => call[0].type === "CMF_LINKEDIN_EVENT");

        button(contacts()[1], "Asked me to stop")!.click();
        expect(events()).toHaveLength(0);

        button(contacts()[1], "Confirm: do not contact")!.click();
        await settle();

        expect(events()).toEqual([[{ type: "CMF_LINKEDIN_EVENT", leadId: "lead-omar", event: "stop" }]]);
    });

    it("opens no address that is not a LinkedIn profile", async () => {
        background.CMF_LIST_DUE_STEPS = { ok: true, steps: [], recent: [{ ...invited, profileUrl: "https://evil.example/in/omar-ali" }] };

        await openPopup("https://www.linkedin.com/in/someone-else/");

        expect(button(contacts()[0], "Open profile")).toBeUndefined();
        expect(button(contacts()[0], "They replied")).toBeDefined();
    });

    it("calls outreach of an unknown kind a contact", async () => {
        background.CMF_LIST_DUE_STEPS = { ok: true, steps: [], recent: [{ ...messaged, kind: "contact" }] };

        await openPopup("https://www.linkedin.com/in/someone-else/");

        expect(contacts()[0].textContent).toContain("Contacted ");
    });

    it("keeps Accepted on a step card that has no invitation date of its own", async () => {
        await openPopup("https://www.linkedin.com/in/someone-else/");

        button(items()[0], "Accepted")!.click();
        await settle();

        expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({ type: "CMF_LINKEDIN_EVENT", leadId: "lead-jane", event: "accepted" });
    });

    it("stays hidden when there is nobody to show", async () => {
        background.CMF_LIST_DUE_STEPS = { ok: true, steps: [] };

        await openPopup("https://www.linkedin.com/in/someone-else/");

        expect(wrap().classList.contains("hidden")).toBe(true);
    });
});
