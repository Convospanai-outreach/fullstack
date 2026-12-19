// Text of an uploaded PDF, split into pieces small enough to embed.
export const MAX_CHUNK_CHARS = 2000;
export const MAX_DOCUMENT_CHARS = 500_000;

/** The selectable text in a PDF, up to the cap. Empty for a scanned one; throws if the file is not a PDF. */
export async function extractPdfText(data: ArrayBuffer): Promise<string> {
    // Loaded on first use: it is large, and the API server is short of memory at boot.
    const { getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(data));
    try {
        // Page by page, so a long document is not read past the cap.
        let text = "";
        for (let n = 1; n <= pdf.numPages && text.length < MAX_DOCUMENT_CHARS; n++) {
            const page = await pdf.getPage(n);
            const { items } = await page.getTextContent();
            text += items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("") + "\n";
            page.cleanup();
        }
        // Postgres refuses NUL characters in text.
        return text.replace(/\u0000/g, "").trim().slice(0, MAX_DOCUMENT_CHARS);
    } finally {
        await pdf.loadingTask.destroy();
    }
}

/** Cuts at whitespace where it can. The pieces join back into the original text. */
export function splitIntoChunks(text: string, size = MAX_CHUNK_CHARS): string[] {
    const chunks: string[] = [];
    for (let start = 0; start < text.length; ) {
        let end = Math.min(start + size, text.length);
        if (end < text.length) {
            const space = text.slice(start, end).search(/\s\S*$/);
            if (space > size / 2) end = start + space + 1;
        }
        chunks.push(text.slice(start, end));
        start = end;
    }
    return chunks;
}
