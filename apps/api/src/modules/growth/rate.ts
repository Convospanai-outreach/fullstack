/** Below this many leads a percentage says more about luck than about the leads. */
export const RATE_MINIMUM = 20;

/** Percent with one decimal, or null when there is too little to divide by. */
export function rate(part: number, whole: number): number | null {
    return whole < RATE_MINIMUM ? null : Math.round((part / whole) * 1000) / 10;
}
