import { cn } from "@/lib/utils";

interface VaultMarkProps {
  className?: string;
}

export function VaultMark({ className }: VaultMarkProps) {
  return (
    <div
      className={cn(
        "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-gold/30 bg-[#090B10] shadow-xs",
        className,
      )}
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="h-5 w-5"
      >
        <path
          d="M7.5 9L16 23.5L24.5 9"
          stroke="#D6B265"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M12.5 9L16 15L19.5 9"
          stroke="#D6B265"
          strokeOpacity="0.55"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  );
}

interface VaultWordmarkProps {
  compact?: boolean;
  className?: string;
}

export function VaultWordmark({
  compact = false,
  className,
}: VaultWordmarkProps) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <VaultMark className={compact ? "h-7 w-7" : "h-8 w-8"} />
      <div className="leading-tight">
        <div
          className={cn(
            "font-semibold tracking-tight text-foreground",
            compact ? "text-sm" : "text-[15px]",
          )}
        >
          Vault Wealth
        </div>
        {!compact ? (
          <div className="text-[10px] font-medium uppercase tracking-[0.16em] text-gold">
            Private Wealth
          </div>
        ) : null}
      </div>
    </div>
  );
}
