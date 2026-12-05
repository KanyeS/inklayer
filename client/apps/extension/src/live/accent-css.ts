import { accentCss } from "@pinmeld/ui/lib/accent";

/**
 * The accent for the panel and its bubbles, in their shadow roots. In the dark the panel shows the accent as text on a
 * dark background too, so links get a lighter tint of it (in place of the built-in violet's light tint).
 */
export function panelAccentCss(accent: string | null | undefined): string {
  const css = accentCss(accent, ":host, :host(.dark)");
  if (!css) return "";
  return `${css}
:host(.dark) button.link:not(.danger),
:host(.dark) .where a {
  color: color-mix(in oklch, var(--primary) 55%, white);
}`;
}

/** The panel's (or bubbles') styles in the server's accent colour; just the styles with no accent. */
export function withAccent(styles: string, accent: string | null | undefined): string {
  const css = panelAccentCss(accent);
  return css ? `${styles}\n${css}` : styles;
}
