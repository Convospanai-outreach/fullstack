"use client";

import { useEffect, useRef } from "react";

const FOCUSABLE =
    'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// For a hand-built modal. Put the returned ref on the dialog panel. While `open`:
// focus moves into the panel, Tab and Shift+Tab stay inside it, Escape calls onClose,
// and focus goes back to what had it before when the panel closes.
// Keys pressed in another dialog opened on top (a confirmAction question) are left to that dialog.
export function useDialogA11y<T extends HTMLElement = HTMLDivElement>(open: boolean, onClose: () => void) {
    const ref = useRef<T>(null);
    const closeRef = useRef(onClose);

    useEffect(() => {
        closeRef.current = onClose;
    });

    useEffect(() => {
        if (!open) return;
        const node = ref.current;
        if (!node) return;
        const previous = document.activeElement as HTMLElement | null;
        const focusable = () => Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE));

        if (!node.contains(document.activeElement)) {
            if (!node.hasAttribute("tabindex")) node.tabIndex = -1;
            (focusable()[0] ?? node).focus();
        }

        const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target instanceof Element ? event.target.closest('[role="dialog"]') : null;
            if (target && !target.contains(node) && !node.contains(target)) return;
            if (event.key === "Escape") {
                event.stopPropagation();
                closeRef.current();
                return;
            }
            if (event.key !== "Tab") return;
            const items = focusable();
            if (items.length === 0) {
                event.preventDefault();
                node.focus();
                return;
            }
            const first = items[0];
            const last = items[items.length - 1];
            const active = document.activeElement;
            if (event.shiftKey && (active === first || !node.contains(active))) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && (active === last || !node.contains(active))) {
                event.preventDefault();
                first.focus();
            }
        };

        document.addEventListener("keydown", onKeyDown);
        return () => {
            document.removeEventListener("keydown", onKeyDown);
            if (previous && document.contains(previous)) previous.focus();
        };
    }, [open]);

    return ref;
}
