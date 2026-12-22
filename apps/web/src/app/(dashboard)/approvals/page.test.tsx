// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/overseer/StalledNudgeList", () => ({ StalledNudgeList: () => null }));

import ApprovalsPage from "./page";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const request = (id: string) => ({
    id, actionType: "MESSAGE_SEND", entityType: "Lead", entityId: id, status: "PENDING", tier: "QUEUED", reason: "Review",
    payload: { subject: "Hi", body: "Body" }, requester: { name: "A", email: "a@example.test", image: "" }, createdAt: new Date().toISOString(),
});

describe("Approvals J/K keys", () => {
    beforeEach(() => {
        vi.stubGlobal("fetch", vi.fn(async (url: string) => ({
            ok: true,
            json: async () => (url === "/api/approvals" ? { requests: [request("one"), request("two")], needsAttention: [] } : {}),
        })));
    });
    afterEach(() => vi.unstubAllGlobals());

    it("moves keyboard focus to the highlighted message, so screen readers follow", async () => {
        const container = document.body.appendChild(document.createElement("div"));
        const root = createRoot(container);
        await act(async () => root.render(<ApprovalsPage />));
        const press = (key: string) => act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key })); });
        const focused = () => (document.activeElement as HTMLElement).dataset["approvalId"];

        press("j");
        expect(focused()).toBe("one");
        press("j");
        expect(focused()).toBe("two");
        press("k");
        expect(focused()).toBe("one");

        act(() => root.unmount());
        container.remove();
    });
});
