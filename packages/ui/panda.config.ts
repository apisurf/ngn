import { defineConfig } from "@pandacss/dev";

/**
 * One palette, two themes.
 *
 * Every colour a component uses is a semantic token with a light and a dark
 * value, so a component never asks which theme it is in. The dark condition is
 * an attribute on <html>, set before first paint by the script in __root.tsx —
 * it follows the OS until someone picks a theme explicitly.
 *
 * Colour means "look here". A run that succeeded, a skip, an INFO line are the
 * normal case and are drawn in greys; amber is a warning or a Stalled run, red a
 * failure. Green is kept for a verdict said in words (a header's "Succeeded",
 * "Healthy"), never for a column of normal rows.
 *
 * The frame itself is ink: the page you are on, a selected row and the one
 * main button are drawn in the text colour, not in a hue. That leaves blue
 * (`accent`, and `info`, the same blue) for what is alive or leads somewhere:
 * a run still going, Follow while it is on, a link, the focus ring, the mark.
 *
 * Timing labels are a categorical series, so `fetch` keeps its colour from one
 * run to the next.
 */
const c = (base: string, dark: string) => ({ value: { base, _dark: dark } });

export default defineConfig({
  // Panda 2 injects no preset on its own: without these two there are no
  // utilities, conditions or default tokens to extend.
  presets: ["@pandacss/preset-base", "@pandacss/preset-panda"],
  preflight: true,
  include: ["./src/**/*.{ts,tsx}"],
  exclude: [],
  jsxFramework: "react",
  // Every style is written through `css()`. Without this Panda also reads JSX
  // props whose names happen to be CSS properties — a prop called `direction`
  // or `size` becomes a junk rule.
  jsxStyleProps: "none",
  outdir: "styled-system",
  conditions: {
    extend: {
      dark: "[data-theme=dark] &",
      light: "[data-theme=light] &",
    },
  },
  theme: {
    extend: {
      tokens: {
        fonts: {
          body: {
            value: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
          },
          mono: {
            value: '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
          },
        },
        radii: {
          xs: { value: "3px" },
          sm: { value: "4px" },
          md: { value: "6px" },
          lg: { value: "8px" },
        },
      },
      semanticTokens: {
        colors: {
          // Surfaces, in the order they stack: the app chrome (top bar, rail,
          // sidebar), the work area, raised cards, and code wells.
          chrome: c("#f3f4f6", "#18181b"),
          canvas: c("#ffffff", "#1f1f23"),
          raised: c("#ffffff", "#26262b"),
          well: c("#f8f9fb", "#19191c"),
          hover: c("#eceef2", "#2c2c32"),
          // A neutral step past `hover`: what is picked, not what is alive.
          selected: c("#e2e5eb", "#35353d"),
          // The task/run header band: the canvas's own white, lifted off what
          // scrolls under it by an edge and a shadow rather than a tint, so
          // "what this is" never reads as one of the details under it. In dark
          // mode a lighter surface does the lifting a shadow cannot.
          masthead: c("#ffffff", "#26262b"),
          mastheadLine: c("#d9dce2", "#3a3a41"),

          fg: c("#18181b", "#e7e7ea"),
          muted: c("#5f6572", "#a1a1aa"),
          faint: c("#9097a3", "#6c6c75"),

          line: c("#e3e5ea", "#303036"),
          lineStrong: c("#cfd3da", "#43434b"),

          // The main button on a page, filled with the text colour.
          ink: c("#18181b", "#ececef"),
          inkHover: c("#34343b", "#ffffff"),
          inkFg: c("#ffffff", "#18181b"),

          accent: c("#1f6feb", "#6ea8fe"),
          accentSoft: c("#e8f0fe", "#1e2a44"),

          ok: c("#15803d", "#4ade80"),
          okSoft: c("#e7f6ec", "#16301f"),
          warn: c("#b45309", "#fbbf24"),
          warnSoft: c("#fdf3e3", "#352a12"),
          bad: c("#c62828", "#f87171"),
          badSoft: c("#fdecec", "#3a1d1f"),
          info: c("#1f6feb", "#6ea8fe"),

          // Timing labels, assigned by a stable hash of the label.
          series1: c("#1d4ed8", "#60a5fa"),
          series2: c("#b45309", "#fbbf24"),
          series3: c("#7e22ce", "#c084fc"),
          series4: c("#0f766e", "#2dd4bf"),
          series5: c("#be185d", "#f472b6"),
          series6: c("#15803d", "#4ade80"),
          series7: c("#7c3aed", "#a78bfa"),
          series8: c("#64748b", "#94a3b8"),

          // JSON syntax.
          synKey: c("#9a3412", "#f0abfc"),
          synString: c("#15803d", "#86efac"),
          synNumber: c("#1d4ed8", "#93c5fd"),
          synBool: c("#7e22ce", "#c4b5fd"),
          synNull: c("#6b7280", "#9ca3af"),
          synPunct: c("#6b7280", "#71717a"),
        },
        shadows: {
          // A card resting on the page, and a menu or panel floating over it.
          card: c(
            "0 1px 2px rgba(16, 24, 40, 0.04), 0 1px 3px rgba(16, 24, 40, 0.06)",
            "0 1px 2px rgba(0, 0, 0, 0.4)",
          ),
          pop: c(
            "0 4px 10px -2px rgba(16, 24, 40, 0.08), 0 14px 32px -8px rgba(16, 24, 40, 0.16)",
            "0 14px 32px -8px rgba(0, 0, 0, 0.7)",
          ),
          masthead: c(
            "0 1px 2px rgba(16, 24, 40, 0.05), 0 6px 14px -6px rgba(16, 24, 40, 0.12)",
            "0 6px 14px -6px rgba(0, 0, 0, 0.6)",
          ),
        },
      },
    },
  },
  globalCss: {
    // A fixed-height workspace, not a document: the shell fills the viewport
    // once and every pane inside it scrolls on its own.
    "html, body": {
      height: "100%",
      overflow: "hidden",
    },
    body: {
      fontFamily: "body",
      fontSize: "13px",
      color: "fg",
      bg: "canvas",
      lineHeight: "1.45",
      margin: 0,
      WebkitFontSmoothing: "antialiased",
      colorScheme: "light",
      _dark: { colorScheme: "dark" },
    },
    "input, button, select, textarea": {
      fontFamily: "inherit",
      fontSize: "inherit",
      color: "inherit",
    },
    "::selection": { bg: "accentSoft" },
    "::-webkit-scrollbar": { width: "10px", height: "10px" },
    "::-webkit-scrollbar-thumb": {
      background: "lineStrong",
      borderRadius: "999px",
      border: "3px solid transparent",
      backgroundClip: "content-box",
    },
    "::-webkit-scrollbar-corner": { background: "transparent" },
  },
});
