import { beforeEach, describe, expect, it, vi } from "vitest";

const { context, findLead, createTasks } = vi.hoisted(() => ({ context: vi.fn(), findLead: vi.fn(), createTasks: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentContextFromRequest: context }));
vi.mock("@/lib/db", () => ({ prisma: { lead: { findUnique: findLead }, task: { createMany: createTasks } } }));

import { POST } from "./route";

const press = (action: string) => POST(new Request("http://localhost/leads/lead-1/action", { method: "POST", body: JSON.stringify({ action }) }) as any, { params: Promise.resolve({ id: "lead-1" }) });

// Nothing on the server sends on LinkedIn, so the lead page's buttons leave a task for whoever pressed them.
describe("POST /leads/[id]/action", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        context.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        findLead.mockResolvedValue({ id: "lead-1", fullName: "Ravi", linkedIn: "https://www.linkedin.com/in/ravi", status: "NEW" });
    });

    it.each([["CONNECT", "Send connection request"], ["MESSAGE", "Send message"]])("%s makes a task for the person who pressed it", async (action, label) => {
        expect((await press(action)).status).toBe(200);
        expect(createTasks.mock.calls[0]![0].data).toEqual([expect.objectContaining({
            teamId: "team-1", userId: "user-1", leadId: "lead-1", title: `LinkedIn: ${label} to Ravi`, description: expect.stringContaining("linkedin.com/in/ravi"),
        })]);
    });

    it("makes no task for a lead who must not be contacted", async () => {
        findLead.mockResolvedValue({ id: "lead-1", linkedIn: "https://www.linkedin.com/in/ravi", status: "DNC" });
        expect((await press("CONNECT")).status).toBe(409);
        expect(createTasks).not.toHaveBeenCalled();
    });

    it("refuses an unknown action and a lead without a profile", async () => {
        expect((await press("POKE")).status).toBe(400);
        findLead.mockResolvedValue({ id: "lead-1", linkedIn: null, status: "NEW" });
        expect((await press("CONNECT")).status).toBe(404);
        expect(createTasks).not.toHaveBeenCalled();
    });
});
