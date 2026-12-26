"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { Circle, Plus, User } from "lucide-react";
import { toast } from "sonner";
import { getBrowserApiBase } from "@/lib/api/browserBase";

export function TaskWidget() {
    const [tasks, setTasks] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [isCreating, setIsCreating] = useState(false);
    const [newTaskTitle, setNewTaskTitle] = useState("");

    useEffect(() => {
        loadTasks();
    }, []);

    const handleCreateTask = async () => {
        if (!newTaskTitle.trim()) return;

        try {
            const res = await fetch(getBrowserApiBase() + "/pipeline/tasks", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    title: newTaskTitle,
                    priority: "MEDIUM"
                })
            });

            if (!res.ok) throw new Error("Failed to create task");

            setNewTaskTitle("");
            setIsCreating(false);
            loadTasks();
            toast.success("Task created");
        } catch (e) {
            toast.error("Failed to create task");
        }
    };

    const loadTasks = async () => {
        try {
            const res = await fetch(getBrowserApiBase() + "/pipeline/tasks?status=TODO");
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            setTasks((await res.json()).data);
            setFailed(false);
        } catch (error) {
            console.error("Failed to load tasks", error);
            setFailed(true);
        } finally {
            setLoading(false);
        }
    };

    const markDone = async (taskId: string) => {
        try {
            const res = await fetch(`${getBrowserApiBase()}/pipeline/tasks/${taskId}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status: "DONE" })
            });

            if (!res.ok) {
                throw new Error('Update failed');
            }

            loadTasks();
        } catch (e) {
            toast.error("Update failed");
        }
    };

    if (loading) return null;

    return (
        <div id="tasks" className="glass-panel p-6 rounded-2xl border border-border space-y-6">
            <div className="flex items-center justify-between">
                <h3 className="text-lg font-bold text-foreground flex items-center gap-2">
                    Tasks <span className="text-xs bg-primary/20 text-primary px-2 py-0.5 rounded-full">{tasks.length === 200 ? "200+" : tasks.length}</span>
                </h3>
                <button data-write
                    onClick={() => setIsCreating(true)}
                    aria-label="Add a task"
                    className="p-2 hover:bg-muted rounded-lg text-muted-foreground hover:text-foreground transition-all">
                    <Plus className="w-5 h-5" />
                </button>
            </div>

            {/* Creation Form */}
            {isCreating && (
                <div className="p-4 bg-muted rounded-xl border border-border space-y-3 animate-in fade-in slide-in-from-top-2">
                    <input
                        autoFocus
                        type="text"
                        placeholder="What needs to be done?"
                        className="w-full bg-background border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:border-primary/30"
                        value={newTaskTitle}
                        onChange={(e) => setNewTaskTitle(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleCreateTask()}
                    />
                    <div className="flex justify-end gap-2">
                        <button
                            onClick={() => setIsCreating(false)}
                            className="px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors">
                            Cancel
                        </button>
                        <button
                            data-write onClick={handleCreateTask}
                            disabled={!newTaskTitle.trim()}
                            className="px-3 py-1.5 bg-primary hover:bg-primary text-primary-foreground text-xs rounded-lg transition-colors disabled:opacity-50">
                            Add Task
                        </button>
                    </div>
                </div>
            )}

            <div className="space-y-3 max-h-96 overflow-y-auto">
                {failed && (
                    <div role="alert" className="py-4 text-center text-sm text-destructive">
                        Tasks could not be loaded. <button onClick={loadTasks} className="underline">Try again</button>
                    </div>
                )}
                {tasks.length === 0 ? !failed && (
                    <div className="py-4 text-center text-muted-foreground text-sm">No open tasks.</div>
                ) : (
                    tasks.map((task) => (
                        <div key={task.id} className="flex items-start gap-4 p-4 rounded-xl border bg-muted border-border">
                            <button
                                data-write onClick={() => markDone(task.id)}
                                aria-label={`Mark done: ${task.title}`}
                                title="Mark done"
                                className="mt-0.5 text-muted-foreground hover:text-primary transition-colors"
                            >
                                <Circle className="w-5 h-5" />
                            </button>
                            <div className="flex-1 min-w-0">
                                <div className="text-sm font-bold tracking-tight text-foreground">{task.title}</div>
                                {task.lead?.doNotContact ? (
                                    <div className="text-xs text-destructive mt-1">Do not contact this lead: they opted out. Mark this task done to remove it.</div>
                                ) : task.description && (
                                    <div className="text-xs text-muted-foreground mt-1 whitespace-pre-wrap break-words">
                                        {String(task.description).split(/(https:\/\/\S+)/).map((part, i) => i % 2
                                            ? <a key={i} href={part} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">{part}</a>
                                            : part)}
                                    </div>
                                )}
                                <div className="flex items-center gap-4 mt-3 text-xs text-muted-foreground">
                                    {task.user?.name && <span>For {task.user.name}</span>}
                                    {task.dueDate && <span>Due {new Date(task.dueDate).toLocaleDateString()}</span>}
                                    {task.lead && (
                                        <Link href={`/leads/${task.lead.id}`} className="flex items-center gap-1.5 text-primary hover:underline">
                                            <User className="w-3 h-3" /> {task.lead.fullName || "Open lead"}
                                        </Link>
                                    )}
                                </div>
                            </div>
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}
