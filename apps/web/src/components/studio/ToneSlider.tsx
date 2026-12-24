"use client"

import * as React from "react"


interface ToneSliderProps {
    label: string
    leftLabel: string
    rightLabel: string
    defaultValue?: number
    onChange?: (value: number) => void
}

export function ToneSlider({ label, leftLabel, rightLabel, defaultValue = 50, onChange }: ToneSliderProps) {
    const [value, setValue] = React.useState(defaultValue)

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const newValue = Number(e.target.value)
        setValue(newValue)
        if (onChange) onChange(newValue)
    }

    return (
        <div className="w-full space-y-3">
            <div className="flex justify-between items-center">
                <span className="text-sm font-medium text-foreground">{label}</span>
                <span className="text-xs text-muted-foreground">{value}%</span>
            </div>

            <div className="relative group">
                <input
                    aria-label={label}
                    type="range"
                    min="0"
                    max="100"
                    value={value}
                    onChange={handleChange}
                    className="w-full h-2 bg-secondary rounded-lg appearance-none cursor-pointer focus:outline-none focus:ring-1 focus:ring-primary/50"
                />
                {/* Custom thumb styles would go here via standard CSS or extensive Tailwind classes if strictly needed, keeping it simple for now */}
            </div>

            <div className="flex justify-between text-xs text-muted-foreground font-medium">
                <span>{leftLabel}</span>
                <span>{rightLabel}</span>
            </div>
        </div>
    )
}
