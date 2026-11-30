"use client";

import { useId, type ReactNode } from "react";

// A 3D holographic funnel in the dashboard's colours (burgundy glass, gold light): elliptical rim,
// a gold energy fill that rises from the spout as `level` goes 0..1, rotating scan rings, and
// particles pouring in while `pouring`. viewBox 0 0 120 160. Rim centre (60, 26); the cone
// narrows to the spout at y 98; the spout ends at y 140.

// Brand colours from packages/ui/tokens.css (--brand-gold-*, sidebar burgundy gradient).
const GOLD = "#C2A36B";
const GOLD_LIGHT = "#DCC392";
const GOLD_DARK = "#A8884F";
const CREAM = "#F3EDE4";
const WINE = "#74253A";
const WINE_MID = "#5C1A2B";
const WINE_DEEP = "#3A0E1A";

const RIM_Y = 26;
const RIM_RX = 44;
const NECK_Y = 98;
const SPOUT_RX = 8;
const BOTTOM_Y = 140;
const TILT = 0.24; // ellipse ry / rx: how far we look down into the funnel

// Front outline: left rim -> neck -> spout -> bottom arc -> spout -> neck -> right rim -> front rim arc.
export const FUNNEL_PATH =
    `M${60 - RIM_RX} ${RIM_Y} L${60 - SPOUT_RX} ${NECK_Y} L${60 - SPOUT_RX} ${BOTTOM_Y} ` +
    `A${SPOUT_RX} ${SPOUT_RX * TILT} 0 0 0 ${60 + SPOUT_RX} ${BOTTOM_Y} L${60 + SPOUT_RX} ${NECK_Y} ` +
    `L${60 + RIM_RX} ${RIM_Y} A${RIM_RX} ${RIM_RX * TILT} 0 0 1 ${60 - RIM_RX} ${RIM_Y} Z`;

export const FUNNEL_COLORS = { glass: WINE_MID, edge: GOLD_LIGHT } as const;

/** Half-width of the funnel at height y. */
function halfWidth(y: number): number {
    if (y >= NECK_Y) return SPOUT_RX;
    return RIM_RX - ((y - RIM_Y) * (RIM_RX - SPOUT_RX)) / (NECK_Y - RIM_Y);
}

export type FunnelMood = "idle" | "thinking" | "happy" | "cheer" | "concerned";

function Mouth({ mood, talking }: { mood: FunnelMood; talking: boolean }) {
    if (talking) {
        // Opens and closes while the funnel is speaking.
        return <ellipse cx="60" cy="60" rx="5" ry="3.5" fill={CREAM} className="holo-talk" />;
    }
    const common = { fill: "none", stroke: CREAM, strokeWidth: 2.4, strokeLinecap: "round" as const };
    if (mood === "cheer") return <path d="M50 56 Q60 70 70 56 Z" fill={CREAM} stroke={CREAM} strokeWidth={2} strokeLinejoin="round" />;
    if (mood === "happy") return <path d="M51 57 Q60 66 69 57" {...common} />;
    if (mood === "concerned") return <path d="M52 63 Q60 57 68 63" {...common} />;
    if (mood === "thinking") return <ellipse cx="60" cy="60" rx="3" ry="3.4" fill={CREAM} />;
    return <path d="M53 59 Q60 63 67 59" {...common} />;
}

/** LED visor face for the funnel bowl; pass as HoloFunnel's children. */
export function FunnelFace({ mood, blink = false, talking = false }: { mood: FunnelMood; blink?: boolean; talking?: boolean }) {
    const thinking = mood === "thinking";
    return (
        <g style={{ filter: `drop-shadow(0 0 2px ${GOLD_LIGHT})` }}>
            {mood === "happy" || mood === "cheer" ? (
                <>
                    <path d="M45 50 Q50 44 55 50" fill="none" stroke={CREAM} strokeWidth="2.6" strokeLinecap="round" />
                    <path d="M65 50 Q70 44 75 50" fill="none" stroke={CREAM} strokeWidth="2.6" strokeLinecap="round" />
                </>
            ) : (
                <>
                    <rect x={thinking ? 46 : 44} y={thinking ? 42 : 44} width="11" height={blink ? 1.4 : 6} rx="2" fill={CREAM} />
                    <rect x={thinking ? 66 : 64} y={thinking ? 42 : 44} width="11" height={blink ? 1.4 : 6} rx="2" fill={CREAM} />
                </>
            )}
            {mood === "concerned" && (
                <>
                    <path d="M43 39 L56 42" stroke="#D06A5B" strokeWidth="2" strokeLinecap="round" />
                    <path d="M77 39 L64 42" stroke="#D06A5B" strokeWidth="2" strokeLinecap="round" />
                </>
            )}
            <Mouth mood={mood} talking={talking} />
        </g>
    );
}

type Props = {
    /** How full the funnel is, 0..1. */
    level: number;
    pouring?: boolean;
    reduceMotion?: boolean;
    /** Label under the spout, e.g. "36%". */
    readout?: string;
    className?: string;
    style?: React.CSSProperties;
    /** Drawn on top of the glass (e.g. <FunnelFace />). */
    children?: ReactNode;
};

export function HoloFunnel({ level, pouring = false, reduceMotion = false, readout, className, style, children }: Props) {
    const id = useId().replace(/:/g, "");
    const clamped = Math.max(0, Math.min(1, level));
    const surfaceY = BOTTOM_Y - clamped * (BOTTOM_Y - RIM_Y);
    const surfaceRx = halfWidth(surfaceY);
    const animate = !reduceMotion;

    return (
        <svg viewBox="0 0 120 160" className={className} style={style} aria-hidden="true">
            <defs>
                <clipPath id={`${id}-clip`}>
                    <path d={FUNNEL_PATH} />
                </clipPath>
                {/* Glass: dark edges, lighter centre, so the cone reads as round. */}
                <linearGradient id={`${id}-glass`} x1="0" x2="1" y1="0" y2="0">
                    <stop offset="0" stopColor={WINE_DEEP} stopOpacity="0.95" />
                    <stop offset="0.35" stopColor={WINE_MID} stopOpacity="0.8" />
                    <stop offset="0.55" stopColor={WINE} stopOpacity="0.7" />
                    <stop offset="1" stopColor={WINE_DEEP} stopOpacity="0.95" />
                </linearGradient>
                <linearGradient id={`${id}-energy`} x1="0" x2="0" y1="1" y2="0">
                    <stop offset="0" stopColor={GOLD_DARK} />
                    <stop offset="0.6" stopColor={GOLD} />
                    <stop offset="1" stopColor={GOLD_LIGHT} />
                </linearGradient>
                <linearGradient id={`${id}-shade`} x1="0" x2="1" y1="0" y2="0">
                    <stop offset="0" stopColor="#1A1414" stopOpacity="0.45" />
                    <stop offset="0.45" stopColor="#1A1414" stopOpacity="0" />
                    <stop offset="1" stopColor="#1A1414" stopOpacity="0.5" />
                </linearGradient>
                <filter id={`${id}-glow`} x="-40%" y="-40%" width="180%" height="180%">
                    <feGaussianBlur stdDeviation="2.2" result="b" />
                    <feMerge>
                        <feMergeNode in="b" />
                        <feMergeNode in="SourceGraphic" />
                    </feMerge>
                </filter>
            </defs>

            {/* Back half of the rim, seen through the opening. */}
            <ellipse cx="60" cy={RIM_Y} rx={RIM_RX} ry={RIM_RX * TILT} fill="#2E0C15" stroke={GOLD} strokeOpacity="0.35" strokeWidth="1" />

            {/* Glass body */}
            <path d={FUNNEL_PATH} fill={`url(#${id}-glass)`} />

            {/* Energy fill, rising from the spout */}
            <g clipPath={`url(#${id}-clip)`}>
                <rect
                    x="0"
                    width="120"
                    y={surfaceY}
                    height={BOTTOM_Y + 4 - surfaceY}
                    fill={`url(#${id}-energy)`}
                    opacity="0.95"
                    style={{ transition: animate ? "all 700ms ease" : "none" }}
                />
                <rect x="0" y="0" width="120" height="160" fill={`url(#${id}-shade)`} />
                {/* Grid lines on the glass */}
                {[44, 62, 80].map((y) => (
                    <ellipse key={y} cx="60" cy={y} rx={halfWidth(y)} ry={halfWidth(y) * TILT} fill="none" stroke={GOLD_LIGHT} strokeOpacity="0.18" strokeWidth="0.6" />
                ))}
                {[-0.55, 0, 0.55].map((t) => (
                    <line key={t} x1={60 + t * RIM_RX} y1={RIM_Y} x2={60 + t * SPOUT_RX} y2={NECK_Y} stroke={GOLD_LIGHT} strokeOpacity="0.14" strokeWidth="0.6" />
                ))}
            </g>

            {/* Liquid surface */}
            {clamped > 0.01 && (
                <ellipse
                    cx="60"
                    cy={surfaceY}
                    rx={surfaceRx}
                    ry={surfaceRx * TILT}
                    fill={GOLD_LIGHT}
                    fillOpacity="0.9"
                    stroke={CREAM}
                    strokeOpacity="0.8"
                    strokeWidth="0.8"
                    filter={`url(#${id}-glow)`}
                    style={{ transition: animate ? "all 700ms ease" : "none" }}
                />
            )}

            {/* Scan rings orbiting the cone */}
            <g filter={`url(#${id}-glow)`}>
                <ellipse cx="60" cy="58" rx={halfWidth(58) + 9} ry={(halfWidth(58) + 9) * TILT} fill="none" stroke={GOLD_LIGHT} strokeOpacity="0.75" strokeWidth="0.9" strokeDasharray="10 6 2 6" className={animate ? "holo-spin" : ""} />
                <ellipse cx="60" cy="112" rx="16" ry={16 * TILT} fill="none" stroke={GOLD} strokeOpacity="0.8" strokeWidth="0.8" strokeDasharray="4 4" className={animate ? "holo-spin-rev" : ""} />
            </g>

            {/* Glowing outline and front rim */}
            <path d={FUNNEL_PATH} fill="none" stroke={GOLD_LIGHT} strokeWidth="1.3" strokeLinejoin="round" filter={`url(#${id}-glow)`} />
            <ellipse cx="60" cy={RIM_Y} rx={RIM_RX} ry={RIM_RX * TILT} fill="none" stroke={GOLD_LIGHT} strokeWidth="1.6" filter={`url(#${id}-glow)`} />
            {/* Specular highlight */}
            <path d={`M${60 - RIM_RX + 10} ${RIM_Y + 6} L${60 - SPOUT_RX + 2} ${NECK_Y - 4}`} stroke="#FBF8F3" strokeOpacity="0.3" strokeWidth="1.6" strokeLinecap="round" />

            {/* Particles pouring in */}
            {pouring && (
                <g fill={GOLD_LIGHT} filter={`url(#${id}-glow)`}>
                    {[0, 1, 2, 3].map((i) => (
                        <circle key={i} cx={56 + (i % 2) * 8} cy={4 + i * 5} r="1.3" className={animate ? "holo-drop" : ""} style={{ animationDelay: `${i * 180}ms` }} />
                    ))}
                </g>
            )}

            {children}

            {readout && (
                <text x="60" y="156" textAnchor="middle" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" fontSize="9" letterSpacing="1" fill={GOLD}>
                    {readout}
                </text>
            )}

            <style>{`
                @keyframes holo-dash { to { stroke-dashoffset: -68; } }
                .holo-spin { animation: holo-dash 4s linear infinite; }
                .holo-spin-rev { animation: holo-dash 3s linear infinite reverse; }
                @keyframes holo-drop { 0% { transform: translateY(-6px); opacity: 0; } 30% { opacity: 1; } 100% { transform: translateY(22px); opacity: 0; } }
                .holo-drop { animation: holo-drop 900ms ease-in infinite; }
                @keyframes holo-talk { 0%, 100% { transform: scaleY(0.3); } 50% { transform: scaleY(1); } }
                .holo-talk { transform-box: fill-box; transform-origin: center; animation: holo-talk 260ms ease-in-out infinite; }
                @media (prefers-reduced-motion: reduce) { .holo-spin, .holo-spin-rev, .holo-drop, .holo-talk { animation: none; } }
            `}</style>
        </svg>
    );
}
