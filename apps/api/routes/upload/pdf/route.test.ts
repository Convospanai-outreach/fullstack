import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockEmbed } = vi.hoisted(() => ({
    mockPrisma: {
        knowledgeBase: { findFirst: vi.fn(), create: vi.fn() },
        knowledgeItem: { createMany: vi.fn() },
    },
    mockEmbed: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: vi.fn(async () => ({ userId: "user-1", teamId: "team-a" })) }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/governance/guard", () => ({ enforcePolicy: vi.fn() }));
vi.mock("@/modules/rag/service/vectorStore", () => ({ embedKnowledgeItem: mockEmbed }));

import { POST } from "./route";
import { splitIntoChunks } from "@/modules/rag/service/pdfText";

// A one-page PDF showing the given text, or an empty page.
function pdf(text: string) {
    const stream = text ? `BT /F1 12 Tf 20 100 Td (${text}) Tj ET` : "";
    const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ];
    let body = "%PDF-1.4\n";
    const offsets = objects.map((object, i) => {
        const at = body.length;
        body += `${i + 1} 0 obj\n${object}\nendobj\n`;
        return at;
    });
    const xref = body.length;
    body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    body += offsets.map((at) => `${String(at).padStart(10, "0")} 00000 n \n`).join("");
    return `${body}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
}

function upload(content: string) {
    const form = new FormData();
    form.append("file", new File([content], "brochure.pdf", { type: "application/pdf" }));
    return POST(new Request("http://localhost/upload", { method: "POST", body: form }) as any);
}

describe("POST /upload/pdf", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.knowledgeBase.findFirst.mockResolvedValue({ id: "kb-1" });
    });

    it("saves the document's text, not the file's bytes, and embeds it", async () => {
        const res = await upload(pdf("Pricing starts at ten dollars"));
        const { documentId } = await res.json();

        expect(res.status).toBe(201);
        const [row] = mockPrisma.knowledgeItem.createMany.mock.calls[0]![0].data;
        expect(row.content).toBe("Pricing starts at ten dollars");
        expect(row.metadata).toMatchObject({ documentId, chunkIndex: 0, originalName: "brochure.pdf" });
        await vi.waitFor(() => expect(mockEmbed).toHaveBeenCalledWith(documentId, "team-a", row.content));
    });

    it.each([
        ["a PDF with no text", pdf(""), 422],
        ["a file that is not a PDF", "just some words", 400],
    ])("refuses %s", async (_name, content, status) => {
        expect((await upload(content)).status).toBe(status);
        expect(mockPrisma.knowledgeItem.createMany).not.toHaveBeenCalled();
    });
});

describe("splitIntoChunks", () => {
    it("keeps every character, in pieces no longer than the limit", () => {
        const text = "alpha beta gamma delta ".repeat(20) + "x".repeat(130);
        const chunks = splitIntoChunks(text, 50);

        expect(chunks.join("")).toBe(text);
        expect(Math.max(...chunks.map((c) => c.length))).toBeLessThanOrEqual(50);
    });
});
