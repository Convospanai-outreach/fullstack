"use client";

import { useState } from "react";
import { Sparkles, Target, Loader2, Save } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { getBrowserApiBase } from "@/lib/api/browserBase";
import SavedProfileMarkets from "./SavedProfileMarkets";
import { MUST_HAVES_HELP, MustHaveFields } from "@/components/icp/MustHaveFields";
import { WhyTheyBuyFields } from "@/components/icp/WhyTheyBuyFields";
import { EMPTY_WHY_THEY_BUY, whyTheyBuyCriteria, whyTheyBuyError, type WhyTheyBuyForm } from "@/modules/icp-builder/whyTheyBuy";
import { mustHavesOf } from "../../../../../../packages/db/leadCheck";

export default function ICPBuilderPage() {
    const [_step, setStep] = useState(1);
    const [loading, setLoading] = useState(false);
    const [generated, setGenerated] = useState(false);
    const [result, setResult] = useState<{ keywords: string[], booleanString: string, personaHook: string } | null>(null);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);

    const [formData, setFormData] = useState({
        industry: "",
        role: "",
        size: "",
        geographies: "",
        painPoints: ""
    });
    const [whyForm, setWhyForm] = useState<WhyTheyBuyForm>(EMPTY_WHY_THEY_BUY);
    const [mustHaves, setMustHaves] = useState(() => mustHavesOf(null));
    const criteria = { ...formData, geographies: formData.geographies.split(/[,;]/).map((g) => g.trim()).filter(Boolean), ...whyTheyBuyCriteria(whyForm) };

    const handleGenerate = async () => {
        setLoading(true);
        try {
            const res = await fetch(getBrowserApiBase() + "/agents/icp", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(formData)
            });

            if (!res.ok) {
                const err = await res.json();
                throw new Error(err.error || "Failed to generate ICP");
            }

            const data = await res.json();
            setResult(data);
            setGenerated(true);
            setSaved(false);
            setStep(2);
            toast.success("Ideal Customer Profile generated!");
        } catch (error: any) {
            console.error("ICP Generation failed", error);
            toast.error(error.message || "Failed to generate ICP");
        } finally {
            setLoading(false);
        }
    };

    const handleSaveProfile = async () => {
        if (!result) return;
        const problem = whyTheyBuyError(whyForm);
        if (problem) {
            toast.error(problem);
            return;
        }
        setSaving(true);
        try {
            const name = [formData.industry, formData.role].filter(Boolean).join(" – ") || "ICP Profile";
            const res = await fetch(getBrowserApiBase() + "/icp-builder/create", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    name,
                    description: formData.painPoints || undefined,
                    // The ticks come last: the AI's answer must not change them.
                    criteria: { ...criteria, ...result, mustHaves },
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || data?.ok === false) {
                throw new Error(data?.error || "Failed to save profile");
            }
            setSaved(true);
            toast.success("Profile saved");
        } catch (error: any) {
            toast.error(error.message || "Failed to save profile");
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="max-w-4xl mx-auto space-y-8">
            <div className="flex items-center gap-4 mb-8">
                <div className="p-3 bg-primary/20 rounded-xl border border-primary/30">
                    <Target className="w-8 h-8 text-primary" />
                </div>
                <div>
                    <h1 className="text-3xl font-bold text-foreground">ICP Builder</h1>
                    <p className="text-muted-foreground">Define your perfect customer profile using AI</p>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
                {/* Left: Input Form */}
                <div className="md:col-span-2 space-y-6">
                    <GlassCard className="p-8 space-y-6">
                        <div className="flex items-center justify-between pb-4 border-b border-border">
                            <h2 className="text-xl font-semibold text-foreground">Target Criteria</h2>
                            <div className="flex items-center gap-2 text-xs text-primary bg-primary/10 px-2 py-1 rounded-full border border-primary/20">
                                <Sparkles className="w-3 h-3" />
                                AI-Powered
                            </div>
                        </div>

                        <div className="space-y-4">
                            <div>
                                <label htmlFor="icp-builder-page-target-industry" className="block text-sm font-medium text-foreground mb-1">Target Industry</label>
                                <input id="icp-builder-page-target-industry"
                                    type="text"
                                    placeholder="e.g. B2B SaaS, FinTech, Healthcare"
                                    className="w-full bg-muted border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary/50 transition-colors"
                                    value={formData.industry}
                                    onChange={(e) => setFormData({ ...formData, industry: e.target.value })}
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label htmlFor="icp-builder-page-decision-maker-role" className="block text-sm font-medium text-foreground mb-1">Decision Maker Role</label>
                                    <input id="icp-builder-page-decision-maker-role"
                                        type="text"
                                        placeholder="e.g. CTO, VP of Sales"
                                        className="w-full bg-muted border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary/50 transition-colors"
                                        value={formData.role}
                                        onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                                    />
                                </div>
                                <div>
                                    <label htmlFor="icp-builder-page-company-size" className="block text-sm font-medium text-foreground mb-1">Company Size</label>
                                    <select id="icp-builder-page-company-size" aria-label="Company Size"
                                        className="w-full bg-muted border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary/50 transition-colors appearance-none"
                                        value={formData.size}
                                        onChange={(e) => setFormData({ ...formData, size: e.target.value })}
                                    >
                                        <option value="">Select size...</option>
                                        <option value="1-10">1-10 employees</option>
                                        <option value="11-50">11-50 employees</option>
                                        <option value="51-200">51-200 employees</option>
                                        <option value="201-500">201-500 employees</option>
                                        <option value="500+">500+ employees</option>
                                    </select>
                                </div>
                            </div>

                            <div>
                                <label htmlFor="icp-builder-page-target-markets-optional" className="block text-sm font-medium text-foreground mb-1">Target Markets (optional)</label>
                                <input id="icp-builder-page-target-markets-optional"
                                    type="text"
                                    placeholder="e.g. India, UAE, United Kingdom"
                                    className="w-full bg-muted border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary/50 transition-colors"
                                    value={formData.geographies}
                                    onChange={(e) => setFormData({ ...formData, geographies: e.target.value })}
                                />
                                <p className="text-xs text-muted-foreground mt-1">Shapes spelling, formality and examples in drafts when a lead has no location of its own.</p>
                            </div>

                            <div>
                                <MustHaveFields criteria={criteria} value={mustHaves} onChange={(v) => { setMustHaves(v); setSaved(false); }} />
                                <p className="text-xs text-muted-foreground mt-1">{MUST_HAVES_HELP}</p>
                            </div>

                            <div>
                                <label htmlFor="icp-builder-page-what-problem-do-you" className="block text-sm font-medium text-foreground mb-1">What problem do you solve for them?</label>
                                <textarea id="icp-builder-page-what-problem-do-you"
                                    placeholder="e.g. They spend too much time manually updating spreadsheets..."
                                    className="w-full bg-muted border border-border rounded-lg px-4 py-3 text-foreground focus:outline-none focus:border-primary/50 transition-colors h-24 resize-none"
                                    value={formData.painPoints}
                                    onChange={(e) => setFormData({ ...formData, painPoints: e.target.value })}
                                />
                            </div>

                            <details className="rounded-lg border border-border p-4" open>
                                <summary className="cursor-pointer text-sm font-semibold text-foreground">Why they buy</summary>
                                <p className="text-xs text-muted-foreground mt-1 mb-4">
                                    Lead fit counts these alongside who the company is. Website signs come from NetJana when it is connected.
                                </p>
                                <WhyTheyBuyFields value={whyForm} onChange={(v) => { setWhyForm(v); setSaved(false); }} />
                            </details>
                        </div>

                        <Button
                            variant="default"
                            className="w-full py-4 text-lg font-medium bg-gradient-to-r from-primary to-primary/60 hover:from-primary hover:to-primary/60 transition-all shadow-lg shadow-primary/25"
                            data-write onClick={handleGenerate}
                            disabled={loading}
                        >
                            {loading ? (
                                <span className="flex items-center gap-2">
                                    <Loader2 className="w-5 h-5 animate-spin" />
                                    Generating Profile...
                                </span>
                            ) : (
                                <span className="flex items-center gap-2">
                                    <Sparkles className="w-5 h-5" />
                                    Generate ICP
                                </span>
                            )}
                        </Button>
                    </GlassCard>
                </div>

                {/* Right: Results Preview */}
                <div className="space-y-6">
                    <div className={`transition - all duration - 500 ${generated && result ? 'opacity-100 translate-y-0' : 'opacity-50 translate-y-4'} `}>
                        <h3 className="text-lg font-medium text-foreground mb-4">AI Analysis Results</h3>

                        {generated && result ? (
                            <div className="space-y-4">
                                <GlassCard className="p-4 border-l-4 border-l-success/30">
                                    <div className="text-sm text-muted-foreground mb-1">Recommended Keywords</div>
                                    <div className="flex flex-wrap gap-2">
                                        {result.keywords.map(k => (
                                            <span key={k} className="px-2 py-1 rounded bg-muted text-xs text-foreground border border-border">{k}</span>
                                        ))}
                                    </div>
                                </GlassCard>

                                <GlassCard className="p-4 border-l-4 border-l-primary/30">
                                    <div className="text-sm text-muted-foreground mb-1">Boolean Search String</div>
                                    <code className="block text-xs text-primary p-2 bg-background rounded border border-border mt-2 font-mono break-all">
                                        {result.booleanString}
                                    </code>
                                </GlassCard>

                                <GlassCard className="p-4 border-l-4 border-l-primary/30">
                                    <div className="text-sm text-muted-foreground mb-1">Generated Persona Hook</div>
                                    <p className="text-sm text-foreground italic mt-2">
                                        "{result.personaHook}"
                                    </p>
                                </GlassCard>

                                <Button data-write className="w-full mt-4" variant="outline" onClick={handleSaveProfile} disabled={saving || saved}>
                                    <Save className="w-4 h-4 mr-2" />
                                    {saving ? "Saving..." : saved ? "Saved" : "Save Profile"}
                                </Button>
                            </div>
                        ) : (
                            <div className="h-64 border-2 border-dashed border-border rounded-xl flex flex-col items-center justify-center text-center p-6 text-muted-foreground">
                                <Sparkles className="w-12 h-12 mb-4 opacity-20" />
                                <p>Fill out the form and hit Generate to see AI magic.</p>
                            </div>
                        )}
                    </div>
                </div>
            </div>
            <SavedProfileMarkets />
        </div>
    );
}
