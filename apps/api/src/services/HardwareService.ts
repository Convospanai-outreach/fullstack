import { logger } from "@/lib/logger";
import { callEdgeNode, getTeamEdgeNode } from "@/lib/edgeNode";

const SHARED_EDGE_URI = process.env['EDGE_NODE_URL'] || process.env['EDGE_NODE_URI'] || 'http://localhost:8000';

// A call that carries a customer's text or tokens: that customer's own node, or nothing.
async function callTeamNode(teamId: string | undefined, path: string, options: { body?: unknown; timeoutMs: number }): Promise<any> {
    const node = teamId ? await getTeamEdgeNode(teamId) : null;
    if (!node) throw new Error("No edge node is connected to this workspace");
    return callEdgeNode(node, path, options);
}

// The server-wide device (EDGE_NODE_URI, the only place EDGE_API_KEY is sent), for calls that carry no customer text:
// the hardware check at startup, and a platform operator acting on no particular team.
async function callSharedNode(path: string, options: { body?: unknown; timeoutMs: number }): Promise<any> {
    const apiKey = process.env['EDGE_API_KEY'];
    const response = await fetch(`${SHARED_EDGE_URI}${path}`, {
        method: options.body === undefined ? 'GET' : 'POST',
        headers: {
            ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
            ...(apiKey ? { 'x-api-key': apiKey } : {}),
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
        signal: AbortSignal.timeout(options.timeoutMs),
    });
    if (!response.ok) throw new Error(`Edge Node HTTP error: ${response.status}`);
    return response.json();
}

export interface SanitizeResponse {
    sanitized_text: string;
    token_map_id: string;
    metadata_tags?: Record<string, string>; // New: Semantic-Aware Tokenization
    stats: Record<string, number>;
}

export interface CritiqueResponse {
    status: 'APPROVED' | 'REJECTED' | 'ERROR';
    score: number;
    reason?: string;
}

export interface SearchResult {
    content: string;
    score: number;
    metadata?: Record<string, any>;
}

export interface Workflow {
    id?: string;
    name: string;
    steps: any[];
    teamId: string;
}

export interface IdentityResponse {
    email?: string;
    name?: string;
    phone?: string;
    [key: string]: any;
}

export interface EdgeNodeStatus {
    connected: boolean;
    hardwareId?: string;
    signatureMatch?: boolean;
    latencyMs?: number;
    error?: string;
}

export interface ActivityEntry {
    id: string;
    function: string;
    entityTypes: string[] | null;
    entityCount: number;
    sessionId: string | null;
    createdAt: string;
}

export class HardwareService {
    /**
     * Verifies that the physical hardware is present and matches the signature.
     * Throws an error if verification fails.
     */
    static async verifyHardwareIdentity(teamId?: string): Promise<void> {
        try {
            // detailed connection log removed for security

            const node = teamId ? await getTeamEdgeNode(teamId) : null;
            const data = node
                ? await callEdgeNode(node, "/health", { timeoutMs: 2000 })
                : await callSharedNode("/health", { timeoutMs: 2000 });
            const { status, hardware_id } = data;

            if (status !== 'ONLINE') {
                throw new Error(`Edge Node reported status: ${status}`);
            }

            // signature log removed for security

            if (!hardware_id) {
                throw new Error('No hardware signature received from Edge Node.');
            }

            // Strict Attestation: the env var names the server-wide device (a team's node is attested by its signed heartbeat)
            const expectedSig = process.env['HARDWARE_SIGNATURE'];
            if (!node && expectedSig && hardware_id !== expectedSig) {
                logger.error(`[HardwareService] CRITICAL: Signature Mismatch! Expected ${expectedSig}, got ${hardware_id}`);
                throw new Error("Hardware Attestation Failed: Signature Mismatch. Potential Rogue Edge Node.");
            }

            logger.info('[HardwareService] Hardware Identity Verified.');
        } catch (error: any) {
            logger.error('[HardwareService] CRITICAL: Hardware verification failed.', error);
            throw new Error(`Hardware Verification Failed: ${error.message}. Ensure the PHYSICAL DEVICE is connected.`);
        }
    }

    /**
     * Non-throwing connection check for dashboard display. Unlike
     * verifyHardwareIdentity(), this never throws - it reports the
     * connection state so the UI can show "disconnected" instead of erroring.
     */
    static async getStatus(teamId?: string): Promise<EdgeNodeStatus> {
        const startedAt = Date.now();
        try {
            const data = teamId
                ? await callTeamNode(teamId, "/health", { timeoutMs: 2000 })
                : await callSharedNode("/health", { timeoutMs: 2000 });
            const latencyMs = Date.now() - startedAt;
            const expectedSig = teamId ? undefined : process.env['HARDWARE_SIGNATURE'];
            return {
                connected: data.status === 'ONLINE',
                hardwareId: data.hardware_id,
                signatureMatch: expectedSig ? data.hardware_id === expectedSig : undefined,
                latencyMs,
            };
        } catch (error: any) {
            return { connected: false, latencyMs: Date.now() - startedAt, error: error.message };
        }
    }

    /**
     * Recent node activity feed - function name, entity types/counts touched,
     * timestamps. The edge node never includes plaintext PII in this response.
     */
    static async getActivity(limit = 50, teamId?: string): Promise<ActivityEntry[]> {
        try {
            const data = await callTeamNode(teamId, `/activity?limit=${limit}`, { timeoutMs: 3000 });
            return data.map((entry: any) => ({
                id: entry.id,
                function: entry.function,
                entityTypes: entry.entityTypes,
                entityCount: entry.entityCount,
                sessionId: entry.sessionId,
                createdAt: entry.createdAt,
            }));
        } catch (error: any) {
            logger.error("Hardware Activity Fetch Error:", error);
            return [];
        }
    }

    static async sanitize(text: string, teamId?: string): Promise<SanitizeResponse> {
        try {
            return await callTeamNode(teamId, `/v1/sanitize`, { body: { text, tenant_id: teamId }, timeoutMs: 5000 });
        } catch (error: any) {
            throw new Error(`Edge Sanitization Failed: ${error.message}`);
        }
    }

    static async critique(text: string, context?: string, teamId?: string): Promise<CritiqueResponse> {
        try {
            return await callTeamNode(teamId, `/v1/critique`, { body: { text, context }, timeoutMs: 5000 });
        } catch (error: any) {
            // "Failsafe - if Edge is offline, Agent MUST fail."
            throw new Error(`Edge Critique Failed: ${error.message}`);
        }
    }

    static async search(query: string, teamId?: string): Promise<SearchResult[]> {
        try {
            const data = await callTeamNode(teamId, `/search`, { body: { query, limit: 3 }, timeoutMs: 5000 });
            return data.results;
        } catch (error: any) {
            logger.error("Hardware Search Error:", error);
            // Fallback to empty array to not break UI, but log error
            return [];
        }
    }

    static async execute(action: string, payload: Record<string, any>, teamId?: string): Promise<boolean> {
        try {
            await (teamId ? callTeamNode(teamId, `/execute`, { body: { action, payload }, timeoutMs: 5000 }) : callSharedNode(`/execute`, { body: { action, payload }, timeoutMs: 5000 }));
            return true;
        } catch (error: any) {
            logger.error("Hardware Execution Error:", error);
            throw new Error("Physical Actuator Unreachable");
        }
    }

    // --- NIDHI-PRAYAS ADDITIONS ---

    static async saveWorkflow(workflow: Workflow, teamId?: string): Promise<void> {
        try {
            logger.info("[HardwareService] Saving Workflow to Sovereign Edge Storage...");
            await callTeamNode(teamId ?? workflow.teamId, `/workflows/save`, { body: { workflow }, timeoutMs: 5000 });
        } catch (error: any) {
            logger.error("Failed to save workflow to Edge Node", error);
            // Non-blocking in dev but critical in prod
            throw error;
        }
    }

    static async getWorkflows(teamId?: string): Promise<Workflow[]> {
        try {
            return await callTeamNode(teamId, `/workflows`, { timeoutMs: 5000 });
        } catch (error) {
            return [];
        }
    }

    static async setComplianceMode(region: 'INDIA' | 'EU', teamId?: string): Promise<void> {
        try {
            logger.info(`[HardwareService] Enforcing Region Compliance: ${region}`);
            await (teamId ? callTeamNode(teamId, `/compliance/mode`, { body: { region }, timeoutMs: 5000 }) : callSharedNode(`/compliance/mode`, { body: { region }, timeoutMs: 5000 }));
        } catch (error) {
            logger.error("Failed to set compliance mode on Edge Node");
        }
    }

    static async tokenBelongsToTeam(
        maskedId: string,
        teamId: string,
        prismaClient: {
            lead: { findFirst(args: { where: { teamId: string; OR: Array<{ email?: string; phone?: string }> }; select: { id: true } }): Promise<{ id: string } | null> };
            scrapingJob: { findMany(args: { where: { teamId: string }; select: { tokenMap: true } }): Promise<Array<{ tokenMap: unknown }>> };
        },
    ): Promise<boolean> {
        const lead = await prismaClient.lead.findFirst({
            where: { teamId, OR: [{ email: maskedId }, { phone: maskedId }] },
            select: { id: true },
        });
        if (lead) return true;

        const jobs = await prismaClient.scrapingJob.findMany({ where: { teamId }, select: { tokenMap: true } });
        return jobs.some((job) => job.tokenMap && typeof job.tokenMap === "object" && Object.prototype.hasOwnProperty.call(job.tokenMap, maskedId));
    }

    static async reIdentify(maskedId: string, purpose: string, teamId?: string): Promise<IdentityResponse> {
        try {
            logger.info(`[HardwareService] Re-identifying a token for purpose: ${purpose}`);
            const data = await callTeamNode(teamId, `/v1/reidentify`, { body: { token: maskedId, tenant_id: teamId }, timeoutMs: 5000 });
            return { original: data.original };
        } catch (error: any) {
            logger.error(`[HardwareService] Re-identification failed: ${error.message}`);
            throw new Error(`Identity Resolution Failed: ${error.message}. Secure enclave unreachable.`);
        }
    }
}

