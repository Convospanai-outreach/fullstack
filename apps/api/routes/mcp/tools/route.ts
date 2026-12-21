import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { mcpManager } from "@/lib/mcp/McpManager";
import { internalErrorMessage } from "@/lib/internalError";

export async function GET(req: NextRequest) {
    // The tool inventory is internal detail: only a signed-in member of a team may list it.
    const { userId, teamId } = await getCurrentContext();
    if (!userId || !teamId) {
        return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
    try {
        await mcpManager.initialize();
        const tools = await mcpManager.getAllTools();
        return NextResponse.json({ ok: true, tools });
    } catch (error: any) {
        console.error("Error fetching MCP tools:", error);
        return NextResponse.json({ ok: false, error: internalErrorMessage(error) }, { status: 500 });
    }
}
