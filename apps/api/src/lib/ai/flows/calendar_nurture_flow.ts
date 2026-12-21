import { aiService } from "@/lib/aiService";
import { logger } from "@/lib/logger";

const NEXT_ACTIONS = ["FOLLOW_UP", "SEND_MATERIAL", "WAIT", "DROP"] as const;
type NextAction = (typeof NEXT_ACTIONS)[number];

/**
 * Calendar Nurture Flow
 * Uses AI to determine the best follow-up action for a calendar event or lead.
 */
export const calendarNurtureFlow = {
    run: async (input: { leadContext: string; eventDetails: string; pastInteractions: string; teamId?: string }) => {
        logger.info("[Genkit] Running calendar nurture flow", { input });

        try {
            const prompt = `
                You are an expert sales development representative.
                Analyze the following lead and calendar event details and past interactions.
                Determine the absolute best next action to nurture this lead.
                
                Lead Context: ${input.leadContext}
                Event Details: ${input.eventDetails}
                Past Interactions: ${input.pastInteractions}
                
                Output JSON strictly matching this format:
                {
                    "success": true,
                    "message": "reasoning for the action",
                    "nextAction": "FOLLOW_UP" | "SEND_MATERIAL" | "WAIT" | "DROP"
                }
            `;
            
            const response = await aiService.askAI(prompt, input.teamId, {
                taskType: "ANALYSIS", 
                expectsJson: true 
            });
            
            const cleaned = response.replace(/```json/g, '').replace(/```/g, '').trim();
            const parsed = JSON.parse(cleaned);
            
            // A JSON reply skips askAI's guardrails: an action the flow does not define (or none) is not a decision,
            // and defaulting it to FOLLOW_UP would create a high-priority task from nothing.
            if (!NEXT_ACTIONS.includes(parsed.nextAction)) {
                throw new Error(`Unusable nextAction: ${String(parsed.nextAction).slice(0, 40)}`);
            }
            return {
                success: true,
                message: typeof parsed.message === "string" && parsed.message ? parsed.message : "Calendar nurture flow executed successfully.",
                nextAction: parsed.nextAction as NextAction
            };
        } catch (error: any) {
            console.error("[Genkit] Calendar nurture flow failed:", error.message);
            // Fallback for resiliency
            return {
                success: false,
                message: "AI analysis failed, defaulting to standard follow-up.",
                nextAction: "FOLLOW_UP"
            };
        }
    }
};
