// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { Modal } from "@/components/ui/Modal";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Modal accessibility", () => {
    it("is a labelled dialog with a named close button", async () => {
        const container = document.createElement("div");
        document.body.appendChild(container);
        const root = createRoot(container);
        await act(async () => {
            root.render(<Modal open onClose={() => undefined} title="Delete lead">body</Modal>);
        });

        const dialog = container.querySelector('[role="dialog"]');
        expect(dialog).not.toBeNull();
        expect(dialog?.getAttribute("aria-modal")).toBe("true");
        const labelId = dialog?.getAttribute("aria-labelledby") ?? "";
        expect(container.querySelector(`[id="${labelId}"]`)?.textContent).toBe("Delete lead");
        expect(container.querySelector('button[aria-label="Close"]')).not.toBeNull();

        await act(async () => root.unmount());
        container.remove();
    });
});

// Icon-only buttons have no text for a screen reader, so each needs an aria-label.
describe("icon-only buttons are named", () => {
    const cases: [string, RegExp][] = [
        ["src/app/(dashboard)/knowledge/page.tsx", /<button\s+onClick=\{handleTestSearch\}[^>]*aria-label=/],
        ["src/app/(dashboard)/settings/keys/page.tsx", /<button onClick=\{copyKey\}[^>]*aria-label=/],
        ["src/app/(dashboard)/settings/audit/page.tsx", /<button[^>]*aria-label=[^>]*>\s*\{expandedRows/],
        ["src/components/support/SupportAssistant.tsx", /<button\s+type="submit"\s+disabled=\{isLoading\}[^>]*aria-label=/],
    ];
    it.each(cases)("%s", (file, pattern) => {
        const source = readFileSync(resolve(process.cwd(), file), "utf8");
        expect(source).toMatch(pattern);
    });
});
