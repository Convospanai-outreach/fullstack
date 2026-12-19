// Text of an uploaded PDF, split into pieces small enough to embed.
export const MAX_CHUNK_CHARS = 2000;

/** The selectable text in a PDF. Empty for a scanned one; throws if the file is not a PDF. */
export async function extractPdfText(data: ArrayBuffer): Promise<string> {
    // Loaded on first use: it is large, and the API server is short of memory at boot.
    const { extractText, getDocumentProxy } = await import("unpdf");
    const pdf = await getDocumentProxy(new Uint8Array(data));
    const { text } = await extractText(pdf, { mergePages: true });
    // Postgres refuses NUL characters in text.
    return text.replace(/\u0000/g, "").trim();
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
