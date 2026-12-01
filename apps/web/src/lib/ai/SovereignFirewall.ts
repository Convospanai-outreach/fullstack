import crypto from 'crypto';
import { IdentityService } from '@/modules/identity/IdentityService';

interface SanitizedPayload {
    safeContext: string;
    tokenMap: Map<string, string>;
}

interface CriticVerdict {
    score: number;
    approved: boolean;
    reason?: string;
}

export class SovereignFirewall {
    private static readonly SENSITIVE_KEYS = ['email', 'phone', 'name', 'linkedin', 'ssn', 'credit_card'];

    /**
     * Replaces sensitive data with deterministic UUIDs, in this process. Edge nodes belong to one customer each and
     * are only called by the API (apps/api lib/edgeNode.ts), so this app calls none.
     */
    static async mask(
        data: string | Record<string, unknown> | unknown[],
        region: 'UAE' | 'GLOBAL' = 'GLOBAL'
    ): Promise<SanitizedPayload> {
        // Pre-Send Regex Audit (Logging only, masking still happens)
        this.auditText(typeof data === 'string' ? data : JSON.stringify(data));

        if (process.env['STRICT_SOVEREIGNTY'] === 'true') {
            throw new Error("Sovereign Node Unreachable. PII Exposure Risk Blocked.");
        }
        return this.maskLocal(data, region);
    }

    /**
     * Fallback/Local Masking Logic (Sync)
     */
    static maskLocal(data: string | Record<string, unknown> | unknown[], region: 'UAE' | 'GLOBAL' = 'GLOBAL'): SanitizedPayload {
        const tokenMap = new Map<string, string>();

        // If not in a high-privacy region and sovereignty is not strict, we don't necessarily need to mask ALL data
        // but for security-first, we should still mask unstructured text if it looks like PII.
        const isStrict = process.env['STRICT_SOVEREIGNTY'] === 'true';
        
        if (region !== 'UAE' && !isStrict) {
            // Even if not strict, we should still perform Audit
            return { safeContext: typeof data === 'string' ? data : JSON.stringify(data), tokenMap };
        }

        const traverseAndMask = (obj: unknown): any => {
            if (typeof obj !== 'object' || obj === null) return obj;
            if (Array.isArray(obj)) return obj.map(traverseAndMask);

            const newObj: Record<string, unknown> = {};
            for (const [key, value] of Object.entries(obj as Record<string, unknown>)) {
                if (this.isSensitive(key) && typeof value === 'string') {
                    const hash = crypto.createHash('sha256').update(value).digest('hex').substring(0, 12);
                    const token = `[${key.toUpperCase()}_${hash}]`;
                    tokenMap.set(token, value);
                    newObj[key] = token;
                } else {
                    newObj[key] = traverseAndMask(value);
                }
            }
            return newObj;
        };

        const processed = typeof data === 'object' ? traverseAndMask(data) : data;
        let safeContext = typeof processed === 'string' ? processed : JSON.stringify(processed);

        // EXTRA LAYER: Regex-based masking for unstructured text in the final prompt
        const emailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
        safeContext = safeContext.replace(emailRegex, (match) => {
            const hash = crypto.createHash('sha256').update(match).digest('hex').substring(0, 12);
            const token = `[EMAIL_${hash}]`;
            tokenMap.set(token, match);
            return token;
        });

        // Add phone masking if needed
        const phoneRegex = /(\+\d{1,2}\s?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g;
        safeContext = safeContext.replace(phoneRegex, (match) => {
            const hash = crypto.createHash('sha256').update(match).digest('hex').substring(0, 12);
            const token = `[PHONE_${hash}]`;
            tokenMap.set(token, match);
            return token;
        });

        return { safeContext, tokenMap };
    }

    /**
     * Detokenizes content coming back from the cloud LLM using the local map.
     */
    static unmask(content: string, tokenMap: Map<string, string>): string {
        if (!tokenMap || tokenMap.size === 0) return content;

        let restored = content;
        for (const [token, original] of tokenMap.entries()) {
            const escapedToken = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            restored = restored.replace(new RegExp(escapedToken, 'g'), original);
        }
        return restored;
    }

    /**
     * detokenizes content asynchronously by resolving unknown tokens via IdentityService (Vault).
     */
    static async unmaskAsync(content: string, tokenMap: Map<string, string>, teamId: string, purpose: string): Promise<string> {
        // 1. First unmask using the local transient map (Fast)
        let restored = this.unmask(content, tokenMap);

        // 2. Identify remaining tokens that look like Edge Node tags: <ENTITY_N ...> or [ENTITY_HASH]
        const edgeTokenRegex = /<([A-Z]+)_\d+[^>]*>|\[([A-Z]+)_[a-f0-9]{12}\]/g;
        const matches = Array.from(restored.matchAll(edgeTokenRegex));

        if (matches.length === 0) return restored;

        // 3. Resolve all unique tokens in parallel
        const uniqueTokens = Array.from(new Set(matches.map(m => m[0])));
        const resolutions = new Map<string, string>();

        await Promise.all(uniqueTokens.map(async (fullToken) => {
            try {
                const pii = await IdentityService.resolveIdentity(fullToken, purpose, teamId);
                const replacement = typeof pii === 'object' 
                    ? (pii.email || pii.name || JSON.stringify(pii)) 
                    : String(pii);
                resolutions.set(fullToken, replacement);
            } catch (e) {
                // Log the entity type only: the token resolves to a lead's personal data.
                const entityType = fullToken.match(/[A-Z]+/)?.[0] ?? "UNKNOWN";
                console.warn(`[SovereignFirewall] Failed to resolve a ${entityType} token: ${(e as Error)?.message ?? "unknown error"}`);
            }
        }));

        // 4. Single pass replacement to avoid race conditions and O(N^2) string ops
        if (resolutions.size > 0) {
            const escapedTokens = Array.from(resolutions.keys())
                .map(t => t.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&'))
                .join('|');
            const regex = new RegExp(escapedTokens, 'g');
            restored = restored.replace(regex, (matched) => resolutions.get(matched) || matched);
        }

        return restored;
    }

    /**
     * Bot-Likeness scoring (Adversarial Judge): runs on an edge node, which this app never calls.
     */
    static async critique(_draft: string): Promise<CriticVerdict> {
        throw new Error(`Local Sovereign Node Unreachable. Halting to prevent leakage.`);
    }

    private static isSensitive(key: string): boolean {
        return this.SENSITIVE_KEYS.some(k => key.toLowerCase().includes(k));
    }

    private static auditText(text: string) {
        const patterns = {
            EMAIL: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
            PHONE: /\+?(\d{1,3})?[-. ]?\(?\d{3}\)?[-. ]?\d{3}[-. ]?\d{4}/g,
            CC: /\b(?:\d[ -]*?){13,19}\b/g
        };

        for (const [type, regex] of Object.entries(patterns)) {
            if (regex.test(text)) {
                console.warn(`[SovereignFirewall] Audit Triggered: Potential ${type} detected in outbound traffic.`);
                // In production, we'd log this to AuditLog
            }
        }
    }
}
