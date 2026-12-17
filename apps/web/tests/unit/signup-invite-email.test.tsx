// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SignupPage from "../../src/app/(marketing)/signup/page";

// An invitee joins the team only if they sign up with the invited address, so the invite link prefills it.

const search = vi.hoisted(() => ({ query: "" }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(search.query) }));
vi.mock("next-auth/react", () => ({ signIn: vi.fn() }));
vi.mock("@/components/auth/TurnstileWidget", () => ({ default: () => null }));
vi.mock("@/components/auth/LinkedInSignInButton", () => ({ default: () => null }));
vi.mock("@/components/auth/PartnerReferralConsent", () => ({ default: () => null }));
vi.mock("@/components/brand/LogoMark", () => ({ LogoMark: () => null }));

let container: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();
const emailValue = () => container.querySelector<HTMLInputElement>('input[aria-label="Work email"]')!.value;
const show = async (query: string) => {
    search.query = query;
    await act(async () => root.render(<SignupPage />));
};
const alertText = () => container.querySelector('[role="alert"]')?.textContent ?? "";
const preview = (body: unknown) => fetchMock.mockResolvedValue({ json: async () => body });

beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

describe("sign-up from an invite link", () => {
    it("fills in the invited email", async () => {
        preview({ valid: true, invitation: { email: "new.person@example.com" } });
        await show("token=a%2Fb");
        expect(fetchMock).toHaveBeenCalledWith("/api/invitations/accept?token=a%2Fb");
        expect(emailValue()).toBe("new.person@example.com");
    });

    it("says why and leaves the field empty when the invite is no longer valid", async () => {
        preview({ valid: false, error: "Invalid invitation link." });
        await show("token=old");
        expect(emailValue()).toBe("");
        expect(alertText()).toContain("Invalid invitation link.");
    });

    it("says so when the invite cannot be checked", async () => {
        fetchMock.mockRejectedValue(new Error("offline"));
        await show("token=a");
        expect(alertText()).toContain("couldn't check your invite link");
    });

    it("drops the earlier address when the link changes to another invite", async () => {
        preview({ valid: true, invitation: { email: "first@example.com" } });
        await show("token=a");
        preview({ valid: true, invitation: { email: "second@example.com" } });
        await show("token=b");
        expect(emailValue()).toBe("second@example.com");
    });

    it("does not look anything up without a token", async () => {
        await show("");
        expect(fetchMock).not.toHaveBeenCalled();
        expect(emailValue()).toBe("");
    });
});
