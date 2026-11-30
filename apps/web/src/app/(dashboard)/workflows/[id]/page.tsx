"use client";

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import WorkflowEditor from '@/modules/workflow/components/WorkflowEditor';
import { ReactFlowProvider } from 'reactflow';
import { getBrowserApiUrl } from '@/lib/api/browserBase';

export default function WorkflowEditorPage() {
    const { id } = useParams();
    const [workflow, setWorkflow] = useState<any>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        if (!id) return;
        setLoading(true);
        setWorkflow(null);
        const ctrl = new AbortController();
        fetch(getBrowserApiUrl(`/workflows/${id}`), { signal: ctrl.signal })
            .then(res => res.json())
            .then(data => {
                setWorkflow(data);
                setLoading(false);
            })
            .catch(err => {
                if (err?.name === "AbortError") return;
                console.error(err);
                setLoading(false);
            });
        return () => ctrl.abort();
    }, [id]);

    if (loading) return <div className="p-8 text-muted-foreground">Loading workflow...</div>;
    if (!workflow || workflow.error) return <div className="p-8 text-destructive">Workflow not found</div>;

    return (
        <div className="h-[calc(100vh-108px)] flex flex-col">
            <div className="px-8 py-4 border-b border-border bg-card backdrop-blur-md flex justify-between items-center z-10">
                <div>
                    <h1 className="text-xl font-bold text-foreground">{workflow.name}</h1>
                    <p className="text-xs text-muted-foreground">{workflow.description || "Draft Workflow"}</p>
                </div>
                <div className="flex gap-2">
                    {/* Actions handled inside Editor currently */}
                </div>
            </div>

            <div className="flex-1 bg-background p-4">
                <ReactFlowProvider>
                    <WorkflowEditor
                        workflowId={id as string}
                        initialNodes={workflow.nodes || []}
                        initialEdges={workflow.edges || []}
                    />
                </ReactFlowProvider>
            </div>
        </div>
    );
}
