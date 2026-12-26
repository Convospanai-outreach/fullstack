"use client";

import { GlassCard } from "@/components/ui/GlassCard";
import { Button } from "@/components/ui/button";

interface Template {
    id: string;
    name: string;
    subject: string;
    body: string;
}

interface TemplateListProps {
    templates: Template[];
    onSelect: (template: Template) => void;
    onDelete: (id: string) => void;
    onCreate: () => void;
}

export default function TemplateList({ templates, onSelect, onDelete, onCreate }: TemplateListProps) {
    return (
        <div className="space-y-4">
            <div className="flex justify-between items-center">
                <h2 className="text-lg font-semibold text-foreground">Email Templates</h2>
                <Button data-write onClick={onCreate} variant="default" className="px-3 py-1 text-sm">
                    + New Template
                </Button>
            </div>

            <div className="grid grid-cols-1 gap-4">
                {templates.map((template) => (
                    <GlassCard key={template.id} className="p-4 hover:bg-foreground/5 transition-colors cursor-pointer group relative" onClick={() => onSelect(template)}>
                        <div className="flex justify-between items-start gap-3">
                            <div className="min-w-0">
                                <h3 className="font-medium text-foreground">{template.name}</h3>
                                <p className="text-sm text-muted-foreground mt-1 truncate max-w-64">{template.subject}</p>
                            </div>
                            <button
                                data-write
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onDelete(template.id);
                                }}
                                className="text-muted-foreground hover:text-destructive [@media(hover:hover)]:opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-opacity"
                            >
                                Delete
                            </button>
                        </div>
                    </GlassCard>
                ))}

                {templates.length === 0 && (
                    <div className="text-center py-8 text-muted-foreground">
                        No templates found. Create one to get started.
                    </div>
                )}
            </div>
        </div>
    );
}
