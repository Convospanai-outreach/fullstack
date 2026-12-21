"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

// A page awaits this instead of calling window.confirm. <ConfirmHost /> (mounted once in the dashboard shell)
// shows the question in an accessible dialog: focus stays inside, Escape cancels. Without a host mounted
// it falls back to the browser prompt so a call never hangs.
type Pending = { message: string; confirmLabel: string; resolve: (ok: boolean) => void };

let show: ((p: Pending) => void) | null = null;

export function confirmAction(message: string, confirmLabel = "Continue"): Promise<boolean> {
    if (!show) return Promise.resolve(typeof window !== "undefined" && window.confirm(message));
    const open = show;
    return new Promise((resolve) => open({ message, confirmLabel, resolve }));
}

export function ConfirmHost() {
    const [pending, setPending] = useState<Pending | null>(null);
    const latest = useRef<Pending | null>(null);

    useEffect(() => {
        latest.current = pending;
    }, [pending]);

    useEffect(() => {
        show = (next) => setPending((current) => {
            current?.resolve(false);
            return next;
        });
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
            <DialogContent>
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
