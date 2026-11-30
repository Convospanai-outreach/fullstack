import type { HiddenFeatureKey } from "@/lib/productFlags";

/** One row of GET /api/settings/hidden-features, as far as the menus need it. */
export interface FeatureStatus {
    key: HiddenFeatureKey;
    built: boolean;
    enabled: boolean;
    disabledByPlatform?: boolean;
    ready?: boolean;
    readinessReason?: string;
    recommendedAction?: string;
    blocker?: "api_key" | "setup" | null;
}

export interface FeatureLock {
    /** Short chip text shown next to the greyed-out link. */
    label: string;
    /** Longer hover text: why it's off and what turns it on. */
    hint: string;
}

// Menus keep every feature visible. A feature that isn't on for the workspace is greyed out
// with this lock; opening it lands on its switch in Settings > Features (proxy.ts redirect).
// Returns null when the feature is live, or when its status isn't known (still loading).
export function featureLock(status: FeatureStatus | undefined): FeatureLock | null {
    if (!status || (status.built && status.enabled)) return null;
    if (status.disabledByPlatform) {
        return { label: "Unavailable", hint: "Switched off for all workspaces for now." };
    }
    const label = status.blocker === "api_key" ? "Needs API key" : status.blocker === "setup" ? "Needs setup" : "Off";
    const hint = [status.readinessReason, status.recommendedAction ?? "Turn it on in Settings > Features."]
        .filter(Boolean)
        .join(" ");
    return { label, hint };
}
