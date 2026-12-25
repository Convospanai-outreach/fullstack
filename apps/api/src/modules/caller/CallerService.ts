import { prisma } from "@/lib/db";
import { ConversationState } from "@prisma/client";
import { ConversationService } from "@/modules/conversation/ConversationService";
import { moveLeadStage } from "@/modules/lead-stage/leadStage";
import { optedOutStatuses } from "@/lib/leadOptOut";
import { lostColumns, type LostReason } from "../../../../../packages/db/leadStage";

export class CallerService {

    /**
     * Helper to ensure coordination queue entry AND conversation thread exist for a lead.
     * Called when a lead scores HOT or WARM — creates the handoff scaffolding.
     * HOT leads rank above WARM ones in the pool, and a WARM lead that later turns HOT is moved up.
     */
    static async ensureQueueEntry(leadId: string, tier: "HOT" | "WARM" = "HOT") {
        const existing = await prisma.meetingCoordinationQueue.findUnique({
            where: { leadId }
        });
        const priority = tier === "HOT" ? 1 : 0;
        // Callers are alerted once per lead turning HOT: a new HOT entry, or a waiting WARM one raised to HOT.
        let newlyHot = false;

        if (!existing) {
            await prisma.meetingCoordinationQueue.create({
                data: {
                    leadId,
                    status: "PENDING",
                    priority
                }
            });
            newlyHot = priority === 1;
        } else if (existing.status === "PENDING" && existing.priority < priority) {
            await prisma.meetingCoordinationQueue.update({ where: { leadId }, data: { priority } });
            newlyHot = true;
        }

        // Ensure a ConversationThread exists and is in HANDOFF_REQUIRED state.
        // Without this, the caller dashboard has no thread to display or transition.
        const existingThread = await prisma.conversationThread.findFirst({
            where: { leadId },
            orderBy: { updatedAt: "desc" }
        });

        if (!existingThread) {
            // Create a new thread and advance it through the required states
            const thread = await ConversationService.startThread(leadId, "EMAIL");
            // INITIATED → ENGAGED → QUALIFIED → HANDOFF_REQUIRED
            await ConversationService.transitionState(thread.id, ConversationState.ENGAGED, `Auto: Lead scored ${tier}`);
            await ConversationService.transitionState(thread.id, ConversationState.QUALIFIED, "Auto: Intent threshold met");
            await ConversationService.transitionState(thread.id, ConversationState.HANDOFF_REQUIRED, "Auto: Queued for human caller");
        } else if (existingThread.state === ConversationState.INITIATED || existingThread.state === ConversationState.ENGAGED || existingThread.state === ConversationState.QUALIFIED) {
            // Thread exists but hasn't reached HANDOFF_REQUIRED yet — advance it
            try {
                if (existingThread.state === ConversationState.INITIATED) {
                    await ConversationService.transitionState(existingThread.id, ConversationState.ENGAGED, `Auto: Lead scored ${tier}`);
                }
                if (existingThread.state === ConversationState.INITIATED || existingThread.state === ConversationState.ENGAGED) {
                    const refreshed = await prisma.conversationThread.findUnique({ where: { id: existingThread.id } });
                    if (refreshed?.state === ConversationState.ENGAGED) {
                        await ConversationService.transitionState(existingThread.id, ConversationState.QUALIFIED, "Auto: Intent threshold met");
                    }
                }
                const refreshed2 = await prisma.conversationThread.findUnique({ where: { id: existingThread.id } });
                if (refreshed2?.state === ConversationState.QUALIFIED) {
                    await ConversationService.transitionState(existingThread.id, ConversationState.HANDOFF_REQUIRED, "Auto: Queued for human caller");
                }
            } catch (transitionErr) {
                console.warn(`[CallerService] Thread ${existingThread.id} could not be advanced to HANDOFF_REQUIRED:`, transitionErr);
            }
        }
        // If thread is already in HANDOFF_REQUIRED, COORDINATING, or beyond — do nothing

        if (newlyHot) await this.notifyCallers(leadId);
    }

    /**
     * Tells every active caller on the lead's team that a HOT lead is waiting in the shared pool. The pool
     * stays first-come-first-served, so everyone is told. Best effort: an alert failure must never undo or
     * block queueing. Uses the user's own notification preferences (in-app and email) via NotificationDispatcher.
     */
    private static async notifyCallers(leadId: string) {
        try {
            const lead = await prisma.lead.findUnique({
                where: { id: leadId },
                select: { teamId: true, fullName: true, company: true },
            });
            if (!lead?.teamId) return;

            const callers = await prisma.teamMember.findMany({
                where: { teamId: lead.teamId, status: "active", userId: { not: null }, user: { enterpriseRole: "CALLER" } },
                select: { userId: true },
            });
            if (callers.length === 0) return;

            // Loaded here, not at the top: it pulls in the email client, which the API boot memory budget avoids.
            const { NotificationDispatcher } = await import("@/lib/notifications");
            const who = [lead.fullName, lead.company].filter(Boolean).join(" at ") || "A lead";
            for (const { userId } of callers) {
                if (!userId) continue;
                await NotificationDispatcher.send(userId, "LEAD", "Hot lead ready to call", `${who} is waiting in the Calling queue.`, { leadId, link: "/caller" });
            }
        } catch (error) {
            console.warn(`[CallerService] Could not alert callers about lead ${leadId}:`, error);
        }
    }

    /**
     * Gets leads that need human attention.
     * Criteria:
     * 1. Conversation State is HANDOFF_REQUIRED or COORDINATING
     * 2. If assigned, match assignedUserId
     * 3. If unassigned, show PENDING items
     */
    static async getQueue(userId: string, teamId: string) {
        // High priority: Assigned to me
        const assigned = await prisma.meetingCoordinationQueue.findMany({
            where: {
                assignedUserId: userId,
                status: { not: "COMPLETED" },
                lead: { teamId }
            },
            include: {
                lead: {
                    include: {
                        threads: {
                            where: { state: { in: ["HANDOFF_REQUIRED", "COORDINATING"] } },
                            include: {
                                entries: {
                                    orderBy: { createdAt: "asc" }
                                }
                            },
                            orderBy: { updatedAt: "desc" },
                            take: 1
                        }
                    }
                }
            },
            orderBy: { priority: "desc" }
        });

        // Unassigned pool (pull mode)
        // Only if user has capacity? For now simpler.
        const pool = await prisma.meetingCoordinationQueue.findMany({
            where: {
                assignedUserId: null,
                status: "PENDING",
                lead: { teamId }
            },
            include: {
                lead: {
                    include: {
                        threads: {
                            where: { state: "HANDOFF_REQUIRED" },
                            include: {
                                entries: {
                                    orderBy: { createdAt: "asc" }
                                }
                            },
                            orderBy: { updatedAt: "desc" },
                            take: 1
                        }
                    }
                }
            },
            take: 10,
            orderBy: { priority: "desc" }
        });

        return { assigned, pool };
    }

    /**
     * Claims a lead from the pool.
     */
    static async claimLead(leadId: string, userId: string, teamId: string) {
        const lead = await prisma.lead.findFirst({ where: { id: leadId, teamId }, select: { id: true } });
        if (!lead) throw new Error("LEAD_NOT_FOUND");

        // Ensure queue entry exists just in case
        await this.ensureQueueEntry(leadId);

        // Assign Queue Item (ATOMIC CHECK). First, so a claim someone else already holds changes nothing on the lead.
        let claimed;
        try {
            claimed = await prisma.meetingCoordinationQueue.update({
                where: { 
                    leadId,
                    assignedUserId: null // ONLY claim if unassigned
                },
                data: {
                    assignedUserId: userId,
                    status: "IN_PROGRESS",
                    updatedAt: new Date()
                }
            });
        } catch (error) {
            // Prisma will throw error if 'where' clause doesn't match
            throw new Error("LEAD_ALREADY_CLAIMED");
        }

        try {
            // Transition Conversation to COORDINATING if not already
            const thread = await prisma.conversationThread.findFirst({
                where: { leadId },
                orderBy: { updatedAt: 'desc' }
            });

            if (thread && thread.state === ConversationState.HANDOFF_REQUIRED) {
                await ConversationService.transitionState(thread.id, ConversationState.COORDINATING, `Claimed by user ${userId}`);
            }

            // Advance Lead.pipelineState to COORDINATING (Fix #3). A lead with a meeting, or a closed one, stays where it is.
            await moveLeadStage(prisma, { leadId, teamId, to: "COORDINATING", cause: "CALLER", why: "claimed by a caller", userId });
        } catch (error) {
            // Back to the pool: a half-made claim could be neither finished nor claimed again.
            await prisma.meetingCoordinationQueue.updateMany({
                where: { leadId, assignedUserId: userId, status: "IN_PROGRESS" },
                data: { assignedUserId: null, status: "PENDING" }
            });
            throw error;
        }

        return claimed;
    }

    /**
     * Completes the calling task.
     */
    static async completeTask(leadId: string, userId: string, teamId: string, outcome: ConversationState, notes?: string, lostReason?: LostReason) {
        const lead = await prisma.lead.findFirst({ where: { id: leadId, teamId }, select: { id: true } });
        if (!lead) throw new Error("LEAD_NOT_FOUND");

        // Verify assignment - only the caller this lead is assigned to (or an
        // unclaimed lead) may complete it. This check previously computed the
        // condition but never enforced it (the throw below was commented out),
        // letting any caller-tier user hijack and complete a colleague's
        // already-claimed handoff task (OPEN-233; OPEN-138 fixed this file's
        // cross-tenant teamId scoping but left this dead code in place).
        const queueItem = await prisma.meetingCoordinationQueue.findUnique({ where: { leadId } });
        if (queueItem?.assignedUserId && queueItem.assignedUserId !== userId) {
            throw new Error("NOT_ASSIGNED_TO_CALLER");
        }

        const thread = await prisma.conversationThread.findFirst({
            where: { leadId },
            orderBy: { updatedAt: 'desc' }
        });

        if (thread) {
            await ConversationService.transitionState(thread.id, outcome, notes);
        }

        // Update queue status AND Lead.pipelineState (Fix #2)
        if (outcome === ConversationState.MEETING_CONFIRMED) {
            await prisma.meetingCoordinationQueue.update({
                where: { leadId },
                data: { status: "COMPLETED" }
            });
            // Never backwards: a held meeting or a closed deal stays.
            await moveLeadStage(prisma, { leadId, teamId, to: "MEETING_CONFIRMED", cause: "CALLER", why: "caller confirmed a meeting", userId });
        } else if (outcome === ConversationState.CLOSED) {
            // The caller page sends CLOSED for "Not Interested", so this is a lost lead, not a win.
            await prisma.meetingCoordinationQueue.update({
                where: { leadId },
                data: { status: "COMPLETED" }
            });
            const lost = { leadId, teamId, to: "CLOSED_LOST", cause: "CALLER", why: "caller marked it lost", userId, lost: lostReason && { reason: lostReason } } as const;
            // An opted-out, bounced or stopped lead keeps that status: LOST would let email send to it again.
            // The check is in the write itself, so an opt-out saved just before this still holds. A won deal stays won.
            const notWon = { status: { not: "WON" } };
            const maySetLost = { ...notWon, NOT: { status: { in: optedOutStatuses(), mode: "insensitive" as const } } };
            const { moved, from } = await moveLeadStage(prisma, { ...lost, where: maySetLost, data: { status: "LOST" } });
            if (!moved && from === "CLOSED_LOST") {
                // Already lost, so there is no move to log, but its status may still say otherwise.
                await prisma.lead.updateMany({
                    where: { id: leadId, teamId, pipelineState: "CLOSED_LOST", ...maySetLost },
                    data: { status: "LOST", lostAt: new Date() }
                });
                // Apart from the status, so an opted-out lead gets its reason too.
                if (lost.lost) {
                    await prisma.lead.updateMany({
                        where: { id: leadId, teamId, pipelineState: "CLOSED_LOST", ...notWon },
                        data: lostColumns(lost.lost)
                    });
                }
            } else if (!moved) {
                await moveLeadStage(prisma, { ...lost, where: notWon });
            }
        }
        // Other outcomes (COORDINATING for VM/callback) — keep queue assigned, no state change

        // Every finished call is a timestamped, lead-scoped touch (the lead was verified against teamId above).
        // The type is what Home counts: CALL_REPLIED when the call became a conversation (meeting confirmed or
        // closed), CALL_CONTACTED when it did not (voicemail, callback), so "made" and "talked" both add up.
        await prisma.leadActivity.create({
            data: {
                leadId,
                channel: "CALL",
                type: outcome === ConversationState.MEETING_CONFIRMED || outcome === ConversationState.CLOSED ? "CALL_REPLIED" : "CALL_CONTACTED",
                title: `Call completed: ${String(outcome).toLowerCase().replaceAll("_", " ")}`,
                notes: notes ?? null,
                createdBy: userId,
            },
        });
    }
}
