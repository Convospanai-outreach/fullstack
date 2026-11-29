import { describe, expect, it, vi } from "vitest";
import { identifyForAnalytics } from "./PostHogIdentify";

function fakePostHog(overrides: Record<string, unknown> = {}) {
  return { __loaded: true, get_distinct_id: vi.fn(() => "anon-1"), get_property: vi.fn(() => "anonymous"), identify: vi.fn(), reset: vi.fn(), ...overrides };
}

describe("identifyForAnalytics", () => {
  it("does nothing without analytics consent", () => {
    const posthog = fakePostHog();
    identifyForAnalytics(posthog, "user-1", false);
    expect(posthog.identify).not.toHaveBeenCalled();
  });

  it("does nothing without a signed-in user", () => {
    const posthog = fakePostHog();
    identifyForAnalytics(posthog, undefined, true);
    expect(posthog.identify).not.toHaveBeenCalled();
  });

  it("identifies an anonymous visitor with the user id only", () => {
    const posthog = fakePostHog();
    identifyForAnalytics(posthog, "user-1", true);
    expect(posthog.reset).not.toHaveBeenCalled();
    expect(posthog.identify).toHaveBeenCalledWith("user-1");
  });

  it("skips users who are already identified", () => {
    const posthog = fakePostHog({ get_distinct_id: vi.fn(() => "user-1"), get_property: vi.fn(() => "identified") });
    identifyForAnalytics(posthog, "user-1", true);
    expect(posthog.identify).not.toHaveBeenCalled();
  });

  it("resets an identified browser when the user signs out", () => {
    const posthog = fakePostHog({ get_distinct_id: vi.fn(() => "user-1"), get_property: vi.fn(() => "identified") });
    identifyForAnalytics(posthog, undefined, true, true);
    expect(posthog.reset).toHaveBeenCalledTimes(1);
    expect(posthog.identify).not.toHaveBeenCalled();
  });

  it("leaves an anonymous browser alone when signed out", () => {
    const posthog = fakePostHog();
    identifyForAnalytics(posthog, undefined, false, true);
    expect(posthog.reset).not.toHaveBeenCalled();
  });

  it("resets before identifying a different signed-in user", () => {
    const posthog = fakePostHog({ get_distinct_id: vi.fn(() => "user-0"), get_property: vi.fn(() => "identified") });
    identifyForAnalytics(posthog, "user-1", true);
    expect(posthog.reset).toHaveBeenCalledTimes(1);
    expect(posthog.identify).toHaveBeenCalledWith("user-1");
  });

  it("queues the call on the snippet stub before posthog-js has loaded", () => {
    const posthog = fakePostHog({ __loaded: undefined });
    identifyForAnalytics(posthog, "user-1", true);
    expect(posthog.get_distinct_id).not.toHaveBeenCalled();
    expect(posthog.identify).toHaveBeenCalledWith("user-1");
  });
});
