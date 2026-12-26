import * as React from "react"

import { cn } from "@/lib/utils"

export interface InputProps
    extends React.InputHTMLAttributes<HTMLInputElement> {
    label?: string;
    hint?: string;
    error?: string;
}

const Input = React.forwardRef<HTMLInputElement, InputProps>(
    ({ className, type, label, hint, error, id, ...props }, ref) => {
        const autoId = React.useId();
        const inputId = id ?? autoId;
        return (
            <div className="space-y-2 w-full">
                {label && <label htmlFor={inputId} className="text-sm font-medium leading-none peer-disabled:cursor-not-allowed peer-disabled:opacity-70">{label}</label>}
                <input
                    id={inputId}
                    type={type}
                    className={cn(
                        "flex h-9 w-full rounded-[2px] border border-border bg-card px-3 py-1 text-sm transition-colors file:border-0 file:bg-transparent file:text-sm file:font-medium placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
                        error && "border-destructive focus-visible:ring-destructive",
                        className
                    )}
                    ref={ref}
                    {...props}
                />
                {error && <p className="text-xs text-destructive font-medium">{error}</p>}
                {hint && !error && <p className="text-xs text-muted-foreground">{hint}</p>}
            </div>
        )
    }
)
Input.displayName = "Input"

export { Input }
