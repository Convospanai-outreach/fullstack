import { NextRequest, NextResponse } from 'next/server';
import { getCurrentContext } from '@/lib/auth';
import { prisma } from '@/lib/db';
import { enforcePolicy } from '@/lib/governance/guard';
import { internalErrorMessage } from "@/lib/internalError";
import { randomUUID } from 'crypto';
import { extractPdfText, splitIntoChunks } from '@/modules/rag/service/pdfText';
import { embedKnowledgeItem } from '@/modules/rag/service/vectorStore';

const MAX_PDF_SIZE = 10 * 1024 * 1024; // 10 MB

export async function POST(req: NextRequest) {
    try {
        const ctx = await getCurrentContext();
        if (!ctx.teamId || !ctx.userId) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
        }

        try {
            await enforcePolicy({ orgId: ctx.teamId, userId: ctx.userId, action: 'UPLOAD' });
        } catch (error: any) {
            return NextResponse.json({ error: error.message }, { status: 403 });
        }

        const formData = await req.formData();
        const file = formData.get('file') as File | null;

        if (!file) {
            return NextResponse.json({ error: 'No file provided. Use form field "file".' }, { status: 400 });
        }

        // Validate file type
        if (file.type !== 'application/pdf' && !file.name.endsWith('.pdf')) {
            return NextResponse.json({ error: 'Only PDF files are accepted.' }, { status: 400 });
        }

        // Validate file size
        if (file.size > MAX_PDF_SIZE) {
            return NextResponse.json(
                { error: `File too large. Maximum size is ${MAX_PDF_SIZE / (1024 * 1024)}MB.` },
                { status: 413 }
            );
        }

        let textContent: string;
        try {
            textContent = await extractPdfText(await file.arrayBuffer());
        } catch {
            return NextResponse.json({ error: 'This file could not be read as a PDF.' }, { status: 400 });
        }
        if (!textContent) {
            return NextResponse.json({ error: 'No text found in this PDF. Scanned pages are not supported.' }, { status: 422 });
        }

        // First, ensure a KnowledgeBase exists for this team
        let knowledgeBase = await prisma.knowledgeBase.findFirst({
            where: { teamId: ctx.teamId }
        });

        if (!knowledgeBase) {
            knowledgeBase = await prisma.knowledgeBase.create({
                data: {
                    teamId: ctx.teamId,
                    name: 'Default Knowledge Base',
                    description: 'Auto-created for document uploads'
                }
            });
        }

        // One KnowledgeItem per chunk. The first chunk's id stands for the whole document.
        const chunks = splitIntoChunks(textContent.substring(0, 500000)); // Cap content at 500K chars
        const ids = chunks.map(() => randomUUID());
        const documentId = ids[0]!;
        const uploadedAt = new Date().toISOString();
        await prisma.knowledgeItem.createMany({
            data: chunks.map((content, chunkIndex) => ({
                id: ids[chunkIndex]!,
                knowledgeBaseId: knowledgeBase.id,
                content,
                metadata: {
                    source: 'PDF',
                    type: 'PDF',
                    originalName: file.name,
                    sizeBytes: file.size,
                    mimeType: file.type,
                    uploadedBy: ctx.userId,
                    uploadedAt,
                    documentId,
                    chunkIndex,
                },
            })),
        });

        // Not awaited: a long document takes longer to embed than the request should stay open.
        const teamId = ctx.teamId;
        void (async () => {
            for (const [i, content] of chunks.entries()) await embedKnowledgeItem(ids[i]!, teamId, content);
        })();

        return NextResponse.json({
            ok: true,
            documentId,
            knowledgeBaseId: knowledgeBase.id,
            title: file.name.replace('.pdf', ''),
            sizeBytes: file.size
        }, { status: 201 });

    } catch (error: any) {
        console.error('[PDF Upload] Error:', error);
        return NextResponse.json({ error: internalErrorMessage(error, "Upload failed") }, { status: 500 });
    }
}
