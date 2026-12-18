import { describe, expect, it, vi } from "vitest";
import { logger } from "./logger";
import { RequestContext } from "./requestContext";

const written = (fn: () => void) => {
    const chunks: string[] = [];
    const spies = [
        vi.spyOn(process.stdout, "write").mockImplementation((chunk: any) => (chunks.push(String(chunk)), true)),
        vi.spyOn((console as any)._stdout ?? process.stdout, "write").mockImplementation((chunk: any) => (chunks.push(String(chunk)), true)),
    ];
    try { fn(); } finally { spies.forEach((spy) => spy.mockRestore()); }
    return chunks.join("");
};

describe("logger", () => {
    it("adds the request's correlation id to a line logged during a request", () => {
        const line = written(() => RequestContext.run({ correlationId: "req-123" }, () => logger.info("hello")));
        expect(line).toContain('"correlationId":"req-123"');
    });

    it("leaves lines logged outside a request unchanged", () => {
        expect(written(() => logger.info("hello"))).not.toContain("correlationId");
    });

    it("gives each request its own id, even when callers send the same correlation id", () => {
        const id = () => written(() => RequestContext.run({ correlationId: "same" }, () => logger.info("hello")))
            .match(/"requestId":"([^"]+)"/)?.[1];
        const first = id();
        expect(first).toBeTruthy();
        expect(id()).not.toBe(first);
    });
});
