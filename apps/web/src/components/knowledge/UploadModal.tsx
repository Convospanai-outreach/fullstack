"use client"

import { useState } from "react"
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { PrimaryButton } from "@/components/ui/PrimaryButton"
import { Input } from "@/components/ui/Input"
import { toast } from "sonner"
import { Loader2, UploadCloud } from "lucide-react"
import { getBrowserApiBase } from "@/lib/api/browserBase";

interface UploadModalProps {
    knowledgeBaseId: string
    onUploadComplete: () => void
}

export function UploadModal({ knowledgeBaseId, onUploadComplete }: UploadModalProps) {
    const [isOpen, setIsOpen] = useState(false)
    const [content, setContent] = useState("")
    const [title, setTitle] = useState("")
    const [loading, setLoading] = useState(false)

    const handleUpload = async () => {
        if (!content || !title) {
            toast.error("Please fill in all fields");
            return;
        }

        setLoading(true)
        try {
            const res = await fetch(`${getBrowserApiBase()}/knowledge/${knowledgeBaseId}/upload`, {
                method: "POST",
                body: JSON.stringify({
                    content,
                    metadata: { title, type: "text", source: "user_upload" }
                })
            })

            if (!res.ok) throw new Error("Upload failed")

            toast.success("Document processed and embedded successfully")
            setIsOpen(false)
            setContent("")
            setTitle("")
            onUploadComplete()
        } catch (error) {
            toast.error("Failed to upload document")
        } finally {
            setLoading(false)
        }
    }

    return (
        <Dialog open={isOpen} onOpenChange={setIsOpen}>
            <DialogTrigger asChild>
                <PrimaryButton className="flex items-center gap-2">
                    <UploadCloud className="w-4 h-4" />
                    Add Source
                </PrimaryButton>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[600px] bg-bg-base/90 backdrop-blur border-border text-foreground">
                <DialogHeader>
                    <DialogTitle>Add Knowledge Source</DialogTitle>
                </DialogHeader>

                <div className="space-y-4 py-4">
                    <div className="space-y-2">
                        <label htmlFor="knowledge-uploadmodal-document-title" className="text-sm font-medium">Document Title</label>
                        <Input id="knowledge-uploadmodal-document-title"
                            placeholder="e.g. Q3 Pricing Guide"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                        />
                    </div>

                    <div className="space-y-2">
                        <label htmlFor="knowledge-uploadmodal-content-context" className="text-sm font-medium">Content / Context</label>
                        <textarea id="knowledge-uploadmodal-content-context"
                            className="glass w-full h-40 p-3 text-sm focus:outline-none focus:border-primary"
                            placeholder="Paste the text content here..."
                            value={content}
                            onChange={(e) => setContent(e.target.value)}
                        />
                        <p className="text-xs text-muted-foreground">
                            This text will be chunked and embedded for AI retrieval.
                        </p>
                    </div>
                </div>

                <div className="flex justify-end gap-3">
                    <button
                        onClick={() => setIsOpen(false)}
                        className="px-4 py-2 text-sm text-muted-foreground hover:text-foreground"
                    >
                        Cancel
                    </button>
                    <PrimaryButton data-write onClick={handleUpload} disabled={loading}>
                        {loading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                        Process & Embed
                    </PrimaryButton>
                </div>
            </DialogContent>
        </Dialog>
    )
}
