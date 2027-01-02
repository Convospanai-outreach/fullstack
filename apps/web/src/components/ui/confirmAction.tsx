"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// A page awaits this instead of calling window.confirm. <ConfirmHost /> (mounted in the dashboard shell and on /superadmin)
// shows the question in an accessible dialog: focus stays inside, Escape cancels. Without a host mounted
// it falls back to the browser prompt so a call never hangs.
type Pending = { message: string; confirmLabel: string; resolve: (ok: boolean) => void };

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
    const opener = useRef<HTMLElement | null>(null);

    useEffect(() => {
        latest.current = pending;
    }, [pending]);

    useEffect(() => {
        show = (next) => {
            // A question that replaces an open one goes back to where the first was asked from.
            if (!latest.current) opener.current = document.activeElement as HTMLElement | null;
            setPending((current) => {
                current?.resolve(false);
                return next;
            });
        };
        return () => {
            show = null;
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
            <DialogContent onCloseAutoFocus={(event) => { event.preventDefault(); opener.current?.focus(); }}>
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
