import type { CSSProperties } from "react";

export const RECHARTS_TOOLTIP_STYLE: {
  contentStyle: CSSProperties;
  labelStyle: CSSProperties;
  itemStyle: CSSProperties;
} = {
  contentStyle: {
    backgroundColor: "var(--popover)",
    color: "var(--popover-foreground)",
    borderColor: "var(--border)",
    borderWidth: "1px",
    borderStyle: "solid",
    borderRadius: "0.5rem",
    boxShadow: "0 10px 15px -3px rgb(0 0 0 / 0.25)",
    fontSize: "12px",
  },
  labelStyle: {
    color: "var(--popover-foreground)",
    fontWeight: 600,
    marginBottom: "4px",
  },
  itemStyle: {
    color: "var(--popover-foreground)",
    paddingTop: "1px",
    paddingBottom: "1px",
  },
};
