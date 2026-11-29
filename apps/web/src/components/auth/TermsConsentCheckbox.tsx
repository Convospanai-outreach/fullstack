"use client";

// Required at signup and on the Google/LinkedIn profile step; the server rejects the form without it.
export default function TermsConsentCheckbox({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
    return (
        <label className="flex items-start gap-2 text-sm text-muted-foreground">
            <input
                required
                type="checkbox"
                name="consent"
                checked={checked}
                onChange={(e) => onChange(e.target.checked)}
                className="mt-0.5 h-4 w-4 flex-shrink-0 accent-primary"
            />
            <span>
                I am 18 or older, signing up for business use, and accept the{" "}
                <a href="/terms" target="_blank" rel="noopener noreferrer" className="underline text-foreground">Terms</a> and{" "}
                <a href="/privacy" target="_blank" rel="noopener noreferrer" className="underline text-foreground">Privacy Policy</a>.
            </span>
        </label>
    );
}
