import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const product = vi.hoisted(() => ({ update: vi.fn(), delete: vi.fn(), getActiveById: vi.fn() }));
const icp = vi.hoisted(() => ({ getById: vi.fn(), update: vi.fn(), delete: vi.fn() }));
vi.mock("../../service/productService", () => ({ productService: product }));
vi.mock("../../../icp-builder/service/icpService", () => ({ icpService: icp }));
vi.mock("@/lib/permissions", () => ({ authorizeRole: vi.fn(), forbiddenUnlessRole: vi.fn().mockResolvedValue(null), TeamRole: { ADMIN: "ADMIN", MEMBER: "MEMBER" } }));
vi.mock("@/lib/auth", () => ({
    getCurrentContext: vi.fn(async () => ({ userId: "u1", teamId: "t1" })),
    getCurrentContextFromRequest: vi.fn(async () => ({ userId: "u1", teamId: "t1" })),
}));

import { DELETE as deleteProduct, PUT as putProduct } from "../productDetail";
import { GET as publicProduct } from "../publicProduct";
import { GET as getIcp } from "../../../icp-builder/api/[id]/get";
import { PUT as putIcp } from "../../../icp-builder/api/[id]/update";
import { DELETE as deleteIcp } from "../../../icp-builder/api/[id]/delete";

// The server hands params to handlers as a Promise.
const context = () => ({ params: Promise.resolve({ id: "p1" }) }) as any;
const request = (method = "GET") => new Request("http://x/item", { method, ...(method === "PUT" ? { body: "{}" } : {}) });

describe("handlers addressed by id", () => {
    beforeEach(() => vi.clearAllMocks());

    it.each([
        ["product delete", () => deleteProduct(request("DELETE"), context()), () => product.delete.mock.calls[0]?.[1]],
        ["product update", () => putProduct(request("PUT"), context()), () => product.update.mock.calls[0]?.[1]],
        ["public product", () => publicProduct(request(), context()), () => product.getActiveById.mock.calls[0]?.[0]],
        ["profile read", () => getIcp(request(), context()), () => icp.getById.mock.calls[0]?.[1]],
        ["profile update", () => putIcp(request("PUT"), context()), () => icp.update.mock.calls[0]?.[1]],
        ["profile delete", () => deleteIcp(request("DELETE"), context()), () => icp.delete.mock.calls[0]?.[1]],
    ])("%s passes the requested id on", async (_name, call, passed) => {
        await call();
        expect(passed()).toBe("p1");
    });

    it("no API handler types params as a plain object", () => {
        const root = path.resolve(__dirname, "../../../../..");
        const offenders = ["routes", "src/modules"].flatMap((dir) =>
            (fs.readdirSync(path.join(root, dir), { recursive: true }) as string[])
                .filter((file) => file.endsWith(".ts") && !file.includes("test"))
                .filter((file) => /\{\s*params\s*\}\s*:\s*\{\s*params\s*:\s*\{/.test(fs.readFileSync(path.join(root, dir, file), "utf8")))
                .map((file) => `${dir}/${file}`),
        );
        expect(offenders).toEqual([]);
    });
});
