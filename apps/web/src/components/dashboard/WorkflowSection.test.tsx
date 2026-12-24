// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { WorkflowSection } from "./WorkflowSection";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Each entry leaves the card on that step.
const none = { leadsImported: false, leadsCount: 0, draftsGenerated: false, draftsCount: 0, followUpsReviewed: false, followUpsCount: 0, pendingSendCount: 0 };
const onStep = {
    1: none,
    2: { ...none, leadsImported: true },
    3: { ...none, leadsImported: true, draftsGenerated: true },
    4: { ...none, leadsImported: true, draftsGenerated: true, followUpsReviewed: true, pendingSendCount: 2 },
};

describe("workflow card on the home page", () => {
    let container: HTMLDivElement;
    let root: Root;
    beforeEach(() => {
        container = document.body.appendChild(document.createElement("div"));
        root = createRoot(container);
    });
    afterEach(() => {
        act(() => root.unmount());
        container.remove();
    });

    it.each([
        [1, ["Import leads →"]],
        [2, ["Generate drafts →"]],
        [3, ["Review approvals →"]],
        [4, ["Open approvals →", "View all drafts"]],
    ] as const)("step %i offers only links that lead somewhere", (step, labels) => {
        act(() => root.render(<WorkflowSection data={onStep[step]} />));

        expect([...container.querySelectorAll("a[href]")].map((a) => a.textContent)).toEqual(labels);
        expect(container.querySelectorAll("button")).toHaveLength(0);
    });
});
