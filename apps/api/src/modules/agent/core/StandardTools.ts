
import { z } from "zod";
import { Tool, toolRegistry } from "./ToolRegistry";
import { SearchService } from "@/modules/search/service/SearchService";

// --- Search Tool ---
const SearchSchema = z.object({
    query: z.string().describe("The search query to execute"),
    limit: z.number().optional().default(5).describe("Number of results to return"),
});

const SearchTool: Tool<z.infer<typeof SearchSchema>> = {
    name: "Search",
    description: "Search the internal database for leads, campaigns, and knowledge.",
    schema: SearchSchema,
    execute: async ({ query, limit }, context) => {
        if (!context?.teamId) return { error: "No team context" };

        const results = await SearchService.globalSearch(context.teamId, query);

        // Flatten results to snippets
        const snippets: any[] = [];

        results.leads.forEach(l => snippets.push({ title: `Lead: ${l.fullName}`, snippet: `${l.jobTitle} at ${l.company}` }));
        results.campaigns.forEach(c => snippets.push({ title: `Campaign: ${c.name}`, snippet: c.description }));
        results.knowledge.forEach(k => snippets.push({ title: `Knowledge: ${k.name}`, snippet: k.description }));

        return snippets.slice(0, limit);
    },
};

// --- Feedback Loop Tool ---
const FeedbackLoopSchema = z.object({
    teamId: z.string().describe("The Team ID context"),
    originalText: z.string().describe("The original AI generated text"),
    editedText: z.string().describe("The user's corrected version"),
    context: z.any().optional().describe("Additional context like tone, audience, etc.")
});

const FeedbackLoopTool: Tool<z.infer<typeof FeedbackLoopSchema>> = {
    name: "Feedback_Loop_Capture",
    description: "Record a user's correction to AI content to improve future generations (RLHF).",
    schema: FeedbackLoopSchema,
    execute: async ({ teamId, originalText, editedText, context }) => {
        // Dynamically import to avoid circular dependencies if any
        const { feedbackLoop } = await import("@/modules/learning/FeedbackLoopService");

        await feedbackLoop.captureEdit(teamId, originalText, editedText, context);

        return { success: true, message: "Feedback captured for model improvement." };
    }
};

// Register them
export function registerStandardTools() {
    toolRegistry.register(SearchTool);
    toolRegistry.register(FeedbackLoopTool);
}
