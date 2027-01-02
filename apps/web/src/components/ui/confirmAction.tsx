"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// A page awaits this instead of calling window.confirm. <ConfirmHost /> (mounted in the dashboard shell and on /superadmin)
// shows the question in an accessible dialog: focus stays inside, Escape cancels. Without a host mounted
// it falls back to the browser prompt so a call never hangs.
type Pending = { message: string; confirmLabel: string; resolve: (ok: boolean) => void };

// Gives focus back to the button that asked. If it is now disabled or gone, its closest remaining parent
// gets focus instead, so Tab carries on from the same place.
function focusBack([opener, ...parents]: HTMLElement[]) {
    opener?.focus();
    if (!opener || document.activeElement === opener) return;
    const parent = parents.find((el) => el.isConnected);
    if (!parent) return;
    if (!parent.hasAttribute("tabindex")) {
        parent.tabIndex = -1;
        parent.addEventListener("blur", () => parent.removeAttribute("tabindex"), { once: true });
    }
    parent.focus({ preventScroll: true });
}

let show: ((p: Pending) => void) | null = null;

export function confirmAction(message: string, confirmLabel = "Continue"): Promise<boolean> {
    // eslint-disable-next-line no-alert -- the one allowed browser prompt: see above
    if (!show) return Promise.resolve(typeof window !== "undefined" && window.confirm(message));
    const open = show;
    return new Promise((resolve) => open({ message, confirmLabel, resolve }));
}

export function ConfirmHost() {
    const [pending, setPending] = useState<Pending | null>(null);
    const latest = useRef<Pending | null>(null);
    const askedFrom = useRef<HTMLElement[]>([]); // the button, then its parents

    useEffect(() => {
        latest.current = pending;
    }, [pending]);

    useEffect(() => {
        // Safari leaves a clicked button unfocused: focus stays on the page or panel around it.
        let clicked: Element | null = null;
        const onClick = (event: MouseEvent) => {
            clicked = event.target instanceof Element ? event.target.closest("button, a[href], input, [tabindex]") : null;
        };
        document.addEventListener("click", onClick, true);
        show = (next) => {
            // A question that replaces an open one goes back to where the first was asked from.
            if (!latest.current) {
                askedFrom.current = [];
                const focused = document.activeElement;
                const opener = clicked && focused?.contains(clicked) ? clicked : focused;
                for (let el = opener as HTMLElement | null; el; el = el.parentElement) askedFrom.current.push(el);
            }
            setPending((current) => {
                current?.resolve(false);
                return next;
            });
        };
        return () => {
            show = null;
            document.removeEventListener("click", onClick, true);
            latest.current?.resolve(false); // leaving the page counts as "no"
        };
    }, []);

    const answer = (ok: boolean) => {
        pending?.resolve(ok);
        setPending(null);
    };

    return (
        <Dialog open={pending !== null} onOpenChange={(open) => { if (!open) answer(false); }}>
            {/* Radix only gives focus back to a DialogTrigger, and this dialog has none. */}
            <DialogContent onCloseAutoFocus={(event) => { event.preventDefault(); focusBack(askedFrom.current); }}>
                <DialogHeader>
                    <DialogTitle>Please confirm</DialogTitle>
                    <DialogDescription>{pending?.message}</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                    <Button variant="outline" onClick={() => answer(false)}>Cancel</Button>
                    <Button onClick={() => answer(true)}>{pending?.confirmLabel}</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
