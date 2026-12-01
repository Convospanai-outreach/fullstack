import Image from "next/image";

type LogoMarkProps = {
    className?: string;
    /** "maroon" (default) for dark backgrounds; "cream" for light ones. */
    variant?: "maroon" | "cream";
    priority?: boolean;
    sizes?: string;
};

export function LogoMark({ className = "h-8 w-8", priority = false, sizes = "32px", variant = "maroon" }: LogoMarkProps) {
    return (
        <Image
            src={`/images/brand/logo-mark-${variant}.png`}
            alt="CraftMyFunnel AI logo"
            width={96}
            height={96}
            priority={priority}
            sizes={sizes}
            className={`shrink-0 rounded-lg object-contain ${className}`}
        />
    );
}
