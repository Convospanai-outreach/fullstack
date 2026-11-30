import { describe, expect, it } from "vitest";
import { journeyNext, type JourneyCounts } from "@/lib/journeyNext";

const moving: JourneyCounts = { leads: 100, newLeads: 5, reached: 40, engaged: 6, meetings: 1, hot: 0, sentLast7Days: 30, connectedMailboxes: 1 };
const item = (type: string, count: number) => ({ type, count, href: `/${type}` });

describe("journeyNext", () => {
    it("puts a broken mailbox first", () => {
        const next = journeyNext({ ...moving, leads: 0 }, [item("mailbox_issues", 2), item("unread_replies", 3)]);
        expect(next).toEqual({ stage: "engage", text: "2 mailboxes have stopped sending.", action: { label: "Reconnect", href: "/mailbox_issues" } });
    });

    it("asks for leads when the funnel is empty, then for a mailbox", () => {
        expect(journeyNext({ ...moving, leads: 0 }, []).stage).toBe("find");
        expect(journeyNext({ ...moving, connectedMailboxes: 0 }, []).action?.href).toBe("/settings/mailboxes");
    });

    it("still nudges about replies when no mailbox is connected", () => {
        expect(journeyNext({ ...moving, connectedMailboxes: 0 }, [item("unread_replies", 2)]).stage).toBe("respond");
    });

    it("answers replies before approving drafts", () => {
        expect(journeyNext(moving, [item("approvals", 4), item("unread_replies", 1)]).text).toBe("1 reply is waiting for an answer.");
        expect(journeyNext(moving, [item("approvals", 4)]).text).toBe("4 drafts are waiting for your approval.");
    });

    it("ignores needs-you items with a zero count, and copes when they failed to load", () => {
        expect(journeyNext(moving, [item("unread_replies", 0)]).stage).toBeNull();
        expect(journeyNext(moving, null).stage).toBeNull();
    });

    it("never says nothing is waiting when the needs-you list failed to load", () => {
        expect(journeyNext(moving, null).text).toBe("Your funnel is moving.");
    });

    it("flags approved messages that haven't gone out, after drafts to approve", () => {
        expect(journeyNext(moving, [item("approved_not_sent", 3)]).text).toBe("3 approved messages haven't gone out yet.");
        expect(journeyNext(moving, [item("approved_not_sent", 3), item("approvals", 1)]).stage).toBe("respond");
    });

    it("flags a quiet week, then hot leads without a meeting", () => {
        expect(journeyNext({ ...moving, sentLast7Days: 0, hot: 2 }, []).action?.label).toBe("Start a sequence");
        expect(journeyNext({ ...moving, hot: 2 }, []).text).toBe("2 hot leads have no meeting yet.");
    });

    it("asks for more leads once most are reached, else reports all clear", () => {
        expect(journeyNext({ ...moving, reached: 85 }, []).stage).toBe("find");
        expect(journeyNext(moving, [])).toEqual({ stage: null, text: "Your funnel is moving. Nothing is waiting on you." });
    });
});
