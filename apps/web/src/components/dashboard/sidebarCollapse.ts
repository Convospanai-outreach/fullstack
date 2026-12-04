// The dashboard sidebar can be collapsed on desktop so a page gets the full width. The choice is
// remembered per browser. Storage can be missing or throw (private windows, blocked site data), so
// every access is guarded and the sidebar simply stays open.

export const SIDEBAR_COLLAPSED_KEY = "cmf.sidebarCollapsed";
export const SIDEBAR_WIDTH_PX = 232;

type StorageLike = Pick<Storage, "getItem" | "setItem">;

// Reading window.localStorage can itself throw (blocked site data), so this never lets that escape.
export function browserStorage(): StorageLike | null {
    try {
        return typeof window === "undefined" ? null : window.localStorage;
    } catch {
        return null;
    }
}

export function readSidebarCollapsed(storage: StorageLike | null | undefined): boolean {
    try {
        return storage?.getItem(SIDEBAR_COLLAPSED_KEY) === "1";
    } catch {
        return false;
    }
}

export function writeSidebarCollapsed(storage: StorageLike | null | undefined, collapsed: boolean): void {
    try {
        storage?.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? "1" : "0");
    } catch {
        // Not remembered; the sidebar still toggles for this visit.
    }
}

// The value of --sidebar-w, which the sidebar, header, journey bar and page offset all follow.
export const sidebarWidthVar = (collapsed: boolean): string => `${collapsed ? 0 : SIDEBAR_WIDTH_PX}px`;
