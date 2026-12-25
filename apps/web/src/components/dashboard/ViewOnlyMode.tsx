"use client";

import { useEffect } from "react";

/**
 * Marks the page view-only for a viewer. Anything that changes data carries `data-write` and is hidden
 * by the rule in globals.css. The mark goes on <html> too, since dialogs render outside the layout.
 */
export function ViewOnlyMode() {
    useEffect(() => {
        document.documentElement.dataset["viewOnly"] = "true";
        return () => { delete document.documentElement.dataset["viewOnly"]; };
    }, []);
    return null;
}

/** Sits at the top of the page content, below the fixed header, so a viewer sees why controls are missing. */
export function ViewOnlyBanner() {
    return (
        <div role="status" className="mb-4 border border-border bg-muted px-4 py-2 text-xs text-muted-foreground">
            You have view-only access to this workspace. Ask an admin if you need to make changes.
        </div>
    );
}
