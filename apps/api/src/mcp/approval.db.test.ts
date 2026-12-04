/**
 * The reviewed-change rules against two real API processes sharing one real Postgres.
 *
 * Runs only when DATABASE_URL is a loopback database with a name listed below: it writes rows and adds a
 * temporary trigger. It runs in CI's API job. Locally, point DATABASE_URL at a throwaway migrated database.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const WEB = "http://localhost:3000";
const SIGNING_SECRET = randomBytes(32).toString("hex");
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

const freePort = () => new Promise<number>((resolve, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as { port: number };
        server.close(() => resolve(port));
    });
});

describe.skipIf(!disposable)("MCP reviewed changes across two API processes and a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let resource = "";
    let a = 0;
    let b = 0;
    const processes: ChildProcess[] = [];

    async function startApi(port: number) {
        let output = "";
        const child = spawn(process.execPath, [createRequire(import.meta.url).resolve("tsx/cli"), "server.ts"], {
            cwd: apiRoot,
            // Only what the process needs, so no test-runner settings or local secrets reach it.
            env: {
                ...Object.fromEntries(["PATH", "Path", "SystemRoot", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "TEMP", "TMP", "DATABASE_URL", "DIRECT_URL"]
                    .filter((key) => process.env[key]).map((key) => [key, process.env[key]])),
                NODE_ENV: "test",
                PORT: String(port),
                DISABLE_REDIS: "true",
                REDIS_URL: "",
                NEXTAUTH_SECRET: SIGNING_SECRET,
                ENCRYPTION_KEY: "ab".repeat(32),
                MCP_ENABLED: "true",
                MCP_PUBLIC_URL: resource,
                MCP_WEB_ORIGIN: WEB,
                MCP_RELAY_SECRET: randomBytes(32).toString("hex"),
            },
            stdio: ["ignore", "pipe", "pipe"],
        });
        processes.push(child);
        const keep = (chunk: Buffer) => { output = (output + chunk.toString()).slice(-4000); };
        child.stdout!.on("data", keep);
        child.stderr!.on("data", keep);
        let ended = "";
        child.once("close", (code, signal) => { ended = `code ${code}, signal ${signal}`; });
        const deadline = Date.now() + 150_000;
        while (Date.now() < deadline) {
            if (ended) throw new Error(`API on ${port} exited (${ended}):\n${output}`);
            const healthy = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.ok, () => false);
            if (healthy) return;
            await new Promise((resolve) => setTimeout(resolve, 500));
        }
        throw new Error(`API on ${port} did not become healthy:\n${output}`);
    }

    /** A signed-in owner with their own workspace and a connected agent. */
    async function connect() {
        const id = randomUUID();
        const user = await prisma.user.create({ data: { email: `mcp-approval-${id}@example.test`, name: "MCP approval test", emailVerified: new Date(), profileCompletedAt: new Date() } });
        const team = await prisma.team.create({ data: { name: `MCP approval ${id}`, members: { create: { userId: user.id, email: user.email!, role: "owner", status: "active" } } } });
        const client = await prisma.mcpOAuthClient.create({ data: { name: "approval test", redirectUris: ["http://127.0.0.1:45454/callback"] } });
        const token = randomBytes(32).toString("base64url");
        const grant = await prisma.mcpOAuthGrant.create({ data: {
            clientId: client.id, userId: user.id, teamId: team.id, sessionVersion: user.sessionVersion, scopes: ["cmf:read", "cmf:write"],
            resource, accessTokenHash: sha256(token), accessExpiresAt: new Date(Date.now() + 3_600_000), expiresAt: new Date(Date.now() + 86_400_000),
        } });
        return { user, team, grant, token };
    }
    type Account = Awaited<ReturnType<typeof connect>>;

    async function createTask(port: number, who: Account, args: Record<string, unknown>) {
        const response = await fetch(`http://127.0.0.1:${port}/mcp`, {
            method: "POST",
            headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${who.token}` },
            body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_task", arguments: args } }),
        });
        expect(response.status).toBe(200);
        const { result } = await response.json() as { result: { structuredContent: { status: number; actionId: string }; content: { text: string }[] } };
        return { status: result.structuredContent.status, actionId: result.structuredContent.actionId, text: result.content.map((part) => part.text).join(" ") };
    }

    /** The browser's approve or reject, signed the way apps/web signs its calls to the API. */
    async function decide(port: number, who: Account, actionId: string, decision: "approve" | "reject" = "approve") {
        const route = `/mcp/actions/${actionId}`;
        const timestamp = String(Date.now());
        const nonce = randomUUID();
        const payload = JSON.stringify(["v2", timestamp, nonce, "POST", route, who.user.id, who.user.email, who.user.enterpriseRole]);
        const response = await fetch(`http://127.0.0.1:${port}${route}`, {
            method: "POST",
            headers: {
                "content-type": "application/json", origin: WEB, "x-craftmyfunnel-user-id": who.user.id,
                "x-craftmyfunnel-user-email": who.user.email!, "x-craftmyfunnel-user-role": who.user.enterpriseRole,
                "x-craftmyfunnel-auth-ts": timestamp, "x-craftmyfunnel-auth-nonce": nonce,
                "x-craftmyfunnel-auth-signature-v2": createHmac("sha256", SIGNING_SECRET).update(payload).digest("hex"),
            },
            body: JSON.stringify({ decision }),
        });
        return response.status;
    }

    const tasks = (who: Account) => prisma.task.count({ where: { teamId: who.team.id } });
    const action = (id: string) => prisma.mcpToolAction.findUniqueOrThrow({ where: { id } });
    const request = () => ({ title: `follow up ${randomUUID()}`, requestId: randomUUID() });
    const pendingRows = (who: Account, count: number) => prisma.mcpToolAction.createMany({ data: Array.from({ length: count }, () => ({
        grantId: who.grant.id, requestId: randomUUID(), operation: "create_task", argumentsJson: "{}", argumentsHash: "seed",
        expiresAt: new Date(Date.now() + 600_000), retainUntil: new Date(Date.now() + 86_400_000),
    })) });

    beforeAll(async () => {
        // server.ts loads apps/api/.env with override, which would replace the database and secrets set here.
        if (existsSync(path.join(apiRoot, ".env"))) throw new Error("Move apps/api/.env aside: it would override this test's database and settings.");
        ({ prisma } = await import("@/lib/db"));
        a = await freePort();
        b = await freePort();
        resource = `http://localhost:${a}/mcp`;
        await startApi(a);
        await startApi(b);
    }, 180_000);

    afterAll(async () => {
        for (const child of processes) child.kill();
        await prisma?.$disconnect();
    });

    it("stores the exact arguments and returns a review link, changing nothing", async () => {
        const who = await connect();
        const args = request();
        const staged = await createTask(a, who, args);
        expect(staged.status).toBe(202);
        expect(staged.text).toContain(`${WEB}/mcp/connect?action=${staged.actionId}`);
        const row = await action(staged.actionId);
        expect(row.status).toBe("PENDING");
        expect(JSON.parse(row.argumentsJson)).toEqual({ title: args.title, priority: "MEDIUM" });
        expect(await tasks(who)).toBe(0);
    });

    it("rejects a different payload under the same requestId, before and after approval", async () => {
        const who = await connect();
        const args = request();
        const staged = await createTask(a, who, args);
        expect((await createTask(b, who, { ...args, title: "something else" })).status).toBe(409);
        expect(await decide(a, who, staged.actionId)).toBe(200);
        expect((await createTask(b, who, { ...args, title: "something else" })).status).toBe(409);
        expect(await tasks(who)).toBe(0);
        expect((await action(staged.actionId)).status).toBe("APPROVED");
    });

    it("stores one request when both processes receive the first call at once", async () => {
        const who = await connect();
        const args = request();
        const [first, second] = await Promise.all([createTask(a, who, args), createTask(b, who, args)]);
        expect(second.actionId).toBe(first.actionId);
        expect(await prisma.mcpToolAction.count({ where: { grantId: who.grant.id } })).toBe(1);
        expect(await tasks(who)).toBe(0);
    });

    it("approves once and applies once when both processes are asked at the same time", async () => {
        const who = await connect();
        const args = request();
        const { actionId } = await createTask(a, who, args);
        const decisions = await Promise.all([decide(a, who, actionId), decide(b, who, actionId)]);
        expect(decisions.sort()).toEqual([200, 409]);
        expect(await prisma.auditLog.count({ where: { entityId: actionId, action: "MCP_ACTION_APPROVED" } })).toBe(1);

        await Promise.all(Array.from({ length: 12 }, (_, i) => createTask(i % 2 ? a : b, who, args)));
        expect(await tasks(who)).toBe(1);
        expect((await action(actionId)).status).toBe("SUCCEEDED");
        const repeat = await createTask(b, who, args);
        expect(repeat.status).toBeLessThan(300);
        expect(await tasks(who)).toBe(1);
        const requested = await prisma.auditLog.findMany({ where: { orgId: who.team.id, action: "MCP_TOOL_REQUESTED" } });
        expect(requested).toHaveLength(1);
    });

    it("does not approve or run an expired request", async () => {
        const who = await connect();
        const unapproved = request();
        const first = await createTask(a, who, unapproved);
        await prisma.mcpToolAction.update({ where: { id: first.actionId }, data: { expiresAt: new Date(Date.now() - 1000) } });
        expect(await decide(b, who, first.actionId)).toBe(410);
        expect((await action(first.actionId)).status).toBe("PENDING");
        expect((await createTask(a, who, unapproved)).status).toBe(410);

        const approved = request();
        const second = await createTask(a, who, approved);
        expect(await decide(a, who, second.actionId)).toBe(200);
        await prisma.mcpToolAction.update({ where: { id: second.actionId }, data: { expiresAt: new Date(Date.now() - 1000) } });
        expect((await createTask(b, who, approved)).status).toBe(410);
        expect(await tasks(who)).toBe(0);
    });

    it("does not run a rejected request", async () => {
        const who = await connect();
        const args = request();
        const { actionId } = await createTask(a, who, args);
        expect(await decide(b, who, actionId, "reject")).toBe(200);
        expect(await decide(a, who, actionId)).toBe(409);
        expect((await createTask(a, who, args)).status).toBe(403);
        expect(await tasks(who)).toBe(0);
    });

    it("refuses the 51st pending request, also when two arrive at once", async () => {
        const full = await connect();
        await pendingRows(full, 50);
        expect((await createTask(a, full, request())).status).toBe(429);
        expect(await prisma.mcpToolAction.count({ where: { grantId: full.grant.id } })).toBe(50);

        const nearly = await connect();
        await pendingRows(nearly, 49);
        const both = await Promise.all([createTask(a, nearly, request()), createTask(b, nearly, request())]);
        expect(both.map((r) => r.status).sort()).toEqual([202, 429]);
        expect(await prisma.mcpToolAction.count({ where: { grantId: nearly.grant.id } })).toBe(50);
    });

    it("marks a failed run as unknown and never runs it again", async () => {
        const who = await connect();
        const args = request();
        const name = `mcp_test_fail_${randomBytes(6).toString("hex")}`;
        // A real 500 from the real handler: the database refuses this one title.
        await prisma.$executeRawUnsafe(`CREATE FUNCTION ${name}() RETURNS trigger AS $$ BEGIN IF NEW.title = '${args.title}' THEN RAISE EXCEPTION 'injected'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
        await prisma.$executeRawUnsafe(`CREATE TRIGGER ${name} BEFORE INSERT ON "Task" FOR EACH ROW EXECUTE FUNCTION ${name}()`);
        let actionId = "";
        try {
            ({ actionId } = await createTask(a, who, args));
            expect(await decide(a, who, actionId)).toBe(200);
            expect((await createTask(a, who, args)).status).toBeGreaterThanOrEqual(500);
        } finally {
            await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${name} ON "Task"`);
            await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${name}()`);
        }
        expect((await action(actionId)).status).toBe("UNKNOWN");
        // The fault is gone, so a retry that ran would now succeed.
        await createTask(b, who, args);
        expect(await tasks(who)).toBe(0);
        expect(await decide(b, who, actionId)).toBe(409);
        expect((await action(actionId)).status).toBe("UNKNOWN");
    });

    it("marks a run left behind by a dead process as unknown and does not repeat it", async () => {
        const who = await connect();
        const args = request();
        const { actionId } = await createTask(a, who, args);
        // The state a killed process leaves: claimed, never finished.
        await prisma.mcpToolAction.update({ where: { id: actionId }, data: { status: "RUNNING", startedAt: new Date(Date.now() - 11 * 60_000) } });
        const { cleanupMcpRecords } = await import("./maintenance");
        await cleanupMcpRecords();
        expect((await action(actionId)).status).toBe("UNKNOWN");
        const retry = await createTask(b, who, args);
        expect(retry.status).toBe(202);
        expect(retry.text).toContain("uncertain");
        expect(await tasks(who)).toBe(0);
    });

    it("audits intent and result without arguments, lead data or prompts", async () => {
        const who = await connect();
        const lead = await prisma.lead.create({ data: { teamId: who.team.id, email: `lead-${randomUUID()}@example.test`, fullName: "Zebedee Quillfeather" } });
        const args = { ...request(), description: "private note about the prospect", leadId: lead.id };
        const { actionId } = await createTask(a, who, args);
        expect(await decide(a, who, actionId)).toBe(200);
        expect((await createTask(b, who, args)).status).toBeLessThan(300);

        const rows = await prisma.auditLog.findMany({ where: { orgId: who.team.id } });
        const own = rows.filter((row) => row.action.startsWith("MCP_"));
        expect(own.map((row) => row.action).sort()).toEqual(["MCP_ACTION_APPROVED", "MCP_TOOL_COMPLETED", "MCP_TOOL_REQUESTED"]);
        for (const row of own) {
            const extra = Object.keys(row.metadata as object).filter((key) => !["tool", "actionId", "status", "durationMs", "argumentsHash"].includes(key));
            expect(extra).toEqual([]);
        }
        // Every audit row for the workspace, including any written by the task route itself.
        const written = JSON.stringify(rows);
        for (const secret of [args.title, args.description, lead.email!, "Zebedee"]) expect(written).not.toContain(secret);
    });
}, 60_000);
