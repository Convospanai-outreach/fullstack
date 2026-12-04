import { describe, expect, it, vi } from "vitest";
import { browserStorage, readSidebarCollapsed, SIDEBAR_COLLAPSED_KEY, sidebarWidthVar, writeSidebarCollapsed } from "@/components/dashboard/sidebarCollapse";

function memoryStorage(initial: Record<string, string> = {}) {
    const data = { ...initial };
    return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => void (data[k] = v) };
}

describe("sidebar collapse", () => {
    it("starts open when nothing is remembered", () => {
        expect(readSidebarCollapsed(memoryStorage())).toBe(false);
    });

    it("remembers a collapse and an expand", () => {
        const storage = memoryStorage();
        writeSidebarCollapsed(storage, true);
        expect(storage.data[SIDEBAR_COLLAPSED_KEY]).toBe("1");
        expect(readSidebarCollapsed(storage)).toBe(true);
        writeSidebarCollapsed(storage, false);
        expect(readSidebarCollapsed(storage)).toBe(false);
    });

    it("stays open, without throwing, when storage is missing or blocked", () => {
        const blocked = {
            getItem: () => {
                throw new Error("blocked");
            },
            setItem: () => {
                throw new Error("blocked");
            },
        };
        expect(readSidebarCollapsed(null)).toBe(false);
        expect(readSidebarCollapsed(blocked)).toBe(false);
        expect(() => writeSidebarCollapsed(blocked, true)).not.toThrow();
        expect(() => writeSidebarCollapsed(undefined, true)).not.toThrow();
    });

    it("treats a throwing localStorage getter as no storage", () => {
        vi.stubGlobal("window", { get localStorage(): Storage { throw new Error("blocked"); } });
        expect(browserStorage()).toBeNull();
        vi.unstubAllGlobals();
    });

    it("gives the page the full width when collapsed", () => {
        expect(sidebarWidthVar(true)).toBe("0px");
        expect(sidebarWidthVar(false)).toBe("232px");
    });
});
