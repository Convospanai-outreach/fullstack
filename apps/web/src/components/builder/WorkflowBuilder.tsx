"use client";

import { useCallback } from 'react';
import ReactFlow, {
    addEdge,
    MiniMap,
    Controls,
    Background,
    useNodesState,
    useEdgesState,
    Node,
    Edge,
    Connection
} from 'reactflow';
import 'reactflow/dist/style.css';
import { HardwareService } from "@/services/HardwareService";

const initialNodes: Node[] = [
    { id: '1', position: { x: 250, y: 5 }, data: { label: 'Start: Lead Detected' }, type: 'input' },
    { id: '2', position: { x: 250, y: 100 }, data: { label: 'Action: Hardware Check' } },
];

const initialEdges: Edge[] = [
    { id: 'e1-2', source: '1', target: '2' }
];

const TEMPLATES = {
    "auto-reply": {
        nodes: [
            { id: '1', position: { x: 250, y: 50 }, data: { label: 'Input: Lead Email' }, type: 'input' },
            { id: '2', position: { x: 250, y: 150 }, data: { label: 'Action: Mask PII' } },
            { id: '3', position: { x: 250, y: 250 }, data: { label: 'AI: Draft Reply' } },
            { id: '4', position: { x: 250, y: 350 }, data: { label: 'Review: Pending' }, type: 'output' },
        ],
        edges: [
            { id: 'e1', source: '1', target: '2' },
            { id: 'e2', source: '2', target: '3' },
            { id: 'e3', source: '3', target: '4' },
        ]
    },
    "contract": {
        nodes: [
            { id: '1', position: { x: 250, y: 50 }, data: { label: 'Input: Contract PDF' }, type: 'input' },
            { id: '2', position: { x: 250, y: 150 }, data: { label: 'Action: OCR & Parse' } },
            { id: '3', position: { x: 150, y: 300 }, data: { label: 'Check: Risk > High?' } },
            { id: '4', position: { x: 400, y: 300 }, data: { label: 'Action: Summarize' } },
        ],
        edges: [
            { id: 'e1', source: '1', target: '2' },
            { id: 'e2', source: '2', target: '3' },
            { id: 'e3', source: '2', target: '4' },
        ]
    },
    "tax": {
        nodes: [
            { id: '1', position: { x: 250, y: 50 }, data: { label: 'Trigger: Quarterly' }, type: 'input' },
            { id: '2', position: { x: 250, y: 150 }, data: { label: 'Action: Fetch Invoices' } },
            { id: '3', position: { x: 250, y: 250 }, data: { label: 'Action: Calculate GST' } },
        ],
        edges: [
            { id: 'e1', source: '1', target: '2' },
            { id: 'e2', source: '2', target: '3' },
        ]
    }
};

export default function WorkflowBuilder() {
    const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes);
    const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges);

    const loadTemplate = (key: keyof typeof TEMPLATES) => {
        const template = TEMPLATES[key];
        setNodes(template.nodes);
        setEdges(template.edges);
    };

    const saveWorkflow = async () => {
        const flow = { nodes, edges };
        console.log("Saving to Edge Node...", flow);

        try {
            const teamId = document.cookie
                .split("; ")
                .find((row) => row.startsWith("convo-workspace-id="))
                ?.split("=")[1];
            if (!teamId) {
                throw new Error("Missing workspace context");
            }

            await HardwareService.saveWorkflow({
                name: "Workflow Builder Draft",
                steps: [{ nodes, edges }],
                teamId
            });
            alert("Workflow saved to local edge node.");
        } catch (e) {
            alert("Failed to save to Edge Node.");
        }
    };

    const onConnect = useCallback((params: Connection) => setEdges((eds) => addEdge(params, eds)), [setEdges]);

    const addNode = (label: string) => {
        const newNode: Node = {
            id: `${nodes.length + 1}`,
            position: { x: Math.random() * 400, y: Math.random() * 400 },
            data: { label: label },
        };
        setNodes((nds) => nds.concat(newNode));
    };

    return (
        <div className="h-[600px] w-full border border-border rounded-lg overflow-hidden bg-background text-foreground flex flex-col">
            <div className="p-4 bg-card border-b border-border flex justify-between items-center">
                <div className="flex gap-2">
                    <button onClick={() => addNode("New Action")} className="px-3 py-1.5 bg-primary rounded hover:bg-primary text-sm">
                        + Action
                    </button>
                    <button onClick={() => addNode("Condition")} className="px-3 py-1.5 bg-primary rounded hover:bg-primary text-sm">
                        + Condition
                    </button>
                    <select
                        aria-label="Load workflow template"
                        className="px-3 py-1.5 bg-secondary rounded text-sm outline-none"
                        onChange={(e) => loadTemplate(e.target.value as any)}
                        defaultValue=""
                    >
                        <option value="" disabled>Load Template...</option>
                        <option value="auto-reply">Auto-Reply to Leads</option>
                        <option value="contract">Contract Review</option>
                        <option value="tax">Tax Filing Query</option>
                    </select>
                </div>
                <button onClick={saveWorkflow} className="px-4 py-1.5 bg-success rounded hover:bg-success text-sm font-semibold">
                    Save to Edge Node
                </button>
            </div>
            <ReactFlow
                nodes={nodes}
                edges={edges}
                onNodesChange={onNodesChange}
                onEdgesChange={onEdgesChange}
                onConnect={onConnect}
                fitView
            >
                <Controls />
                <MiniMap />
                <Background gap={12} size={1} />
            </ReactFlow>
        </div>
    );
}
