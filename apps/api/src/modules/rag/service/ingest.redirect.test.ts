import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { lookup } from "node:dns/promises";
import { ingestService } from "./ingest";
import { vectorStore } from "./vectorStore";
import { guardedRequest } from "@/lib/safePublicFetch";

// OPEN-273. The real early guard (assertSafeWebhookUrl) runs on every hop; the
// request itself is stubbed, since the connect-time guard is tested with
// guardedRequest in safePublicFetch and the webhook rebinding tests.
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("./vectorStore", () => ({ vectorStore: { addDocument: vi.fn() } }));
vi.mock("@/lib/safePublicFetch", async (importActual) => ({
    ...(await importActual<typeof import("@/lib/safePublicFetch")>()),
    guardedRequest: vi.fn(),
}));
vi.mock("node:dns/promises", async (importActual) => {
    const actual = await importActual<typeof import("node:dns/promises")>();
    return { ...actual, lookup: vi.fn(actual.lookup) };
});
const { lookup: realLookup } = await vi.importActual<typeof import("node:dns/promises")>("node:dns/promises");
const PUBLIC = [{ address: "93.184.216.34", family: 4 }];

const PAGE = "<html><body>" + "Legitimate page content for the knowledge base. ".repeat(5) + "</body></html>";
const NON_PUBLIC = "Webhook URL resolves to a non-public address";
const ok = (body = PAGE, truncated = false) => ({ status: 200, headers: {}, body, truncated });
const redirect = (location: string, status = 302) => ({ status, headers: { location }, body: "", truncated: false });

describe("IngestService.ingestUrl redirect handling (OPEN-273)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (lookup as Mock).mockReset().mockImplementation(realLookup);
        (vectorStore.addDocument as Mock).mockResolvedValue({ id: "doc-1" });
    });

    it("refuses a 302 to an internal address and never requests it", async () => {
        (lookup as Mock).mockResolvedValueOnce(PUBLIC);
        (guardedRequest as Mock).mockResolvedValueOnce(redirect("http://127.0.0.1:9/admin"));

        await expect(ingestService.ingestUrl("http://attacker.example/page", "kb-1")).rejects.toThrow(NON_PUBLIC);

        expect(guardedRequest).toHaveBeenCalledTimes(1);
        expect(vectorStore.addDocument).not.toHaveBeenCalled();
    });

    it("refuses a 302 to the cloud metadata address 169.254.169.254", async () => {
        (lookup as Mock).mockResolvedValueOnce(PUBLIC);
        (guardedRequest as Mock).mockResolvedValueOnce(redirect("http://169.254.169.254/latest/meta-data/iam/security-credentials/"));

        await expect(ingestService.ingestUrl("http://attacker.example/page", "kb-1")).rejects.toThrow(NON_PUBLIC);

        expect(guardedRequest).toHaveBeenCalledTimes(1);
        expect(vectorStore.addDocument).not.toHaveBeenCalled();
    });

    it("still follows a same-site redirect and ingests the final page", async () => {
        (lookup as Mock).mockResolvedValue(PUBLIC);
        (guardedRequest as Mock).mockResolvedValueOnce(redirect("/new/", 301)).mockResolvedValueOnce(ok());

        const result = await ingestService.ingestUrl("http://site.example/old", "kb-1");

        expect(result.length).toBeGreaterThan(0);
        expect((guardedRequest as Mock).mock.calls[1][0]).toBe("http://site.example/new/");
        expect(vectorStore.addDocument).toHaveBeenCalledWith(
            expect.stringContaining("Legitimate page content"),
            "kb-1",
            { source: "http://site.example/old", type: "URL" }
        );
    });

    it("stops after 3 redirects", async () => {
        (lookup as Mock).mockResolvedValue(PUBLIC);
        (guardedRequest as Mock).mockImplementation(async () => redirect("/hop"));

        await expect(ingestService.ingestUrl("http://loop.example/start", "kb-1")).rejects.toThrow("Too many redirects");

        expect(guardedRequest).toHaveBeenCalledTimes(4); // the original request plus 3 followed redirects
        expect(vectorStore.addDocument).not.toHaveBeenCalled();
    });

    it.each(["file:///etc/passwd", "ftp://example.com/file.txt", "gopher://127.0.0.1:6379/_INFO"])(
        "refuses the non-http URL %s",
        async (url) => {
            await expect(ingestService.ingestUrl(url, "kb-1")).rejects.toThrow(/protocol .* is not allowed/);
            expect(guardedRequest).not.toHaveBeenCalled();
            expect(vectorStore.addDocument).not.toHaveBeenCalled();
        }
    );

    it("refuses a 302 to a non-http URL", async () => {
        (lookup as Mock).mockResolvedValueOnce(PUBLIC);
        (guardedRequest as Mock).mockResolvedValueOnce(redirect("file:///etc/passwd"));

        await expect(ingestService.ingestUrl("http://attacker.example/page", "kb-1"))
            .rejects.toThrow("Webhook URL protocol file: is not allowed");
        expect(vectorStore.addDocument).not.toHaveBeenCalled();
    });

    it("refuses a body over the 5 MB cap", async () => {
        (lookup as Mock).mockResolvedValue(PUBLIC);
        (guardedRequest as Mock).mockResolvedValueOnce(ok("a", true));

        await expect(ingestService.ingestUrl("http://big.example/huge", "kb-1")).rejects.toThrow("exceeds 5242880 bytes");
        expect(vectorStore.addDocument).not.toHaveBeenCalled();
    });

    it("fails on an error status", async () => {
        (lookup as Mock).mockResolvedValue(PUBLIC);
        (guardedRequest as Mock).mockResolvedValueOnce({ status: 404, headers: {}, body: "", truncated: false });

        await expect(ingestService.ingestUrl("http://site.example/missing", "kb-1")).rejects.toThrow("HTTP 404");
    });

    it("gives up when the guard's DNS lookup outlasts the fetch deadline", async () => {
        // dns.lookup takes no signal; a resolver that never answers must still
        // end at the deadline. The 15s deadline is shortened to keep the test fast.
        const realTimeout = AbortSignal.timeout.bind(AbortSignal);
        const timeoutSpy = vi.spyOn(AbortSignal, "timeout").mockImplementationOnce(() => realTimeout(50));
        (lookup as Mock).mockReturnValueOnce(new Promise(() => {}));

        try {
            await expect(ingestService.ingestUrl("http://slow-dns.example/page", "kb-1"))
                .rejects.toMatchObject({ name: "TimeoutError" });
        } finally {
            timeoutSpy.mockRestore();
        }
        expect(vectorStore.addDocument).not.toHaveBeenCalled();
    });
});
