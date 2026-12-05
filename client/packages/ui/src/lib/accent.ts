/**
 * An instance's accent colour (chosen by its administrators) in place of the built-in violet: the `--primary` tokens,
 * with text on them in black or white, whichever reads better. Shared by the web app and the extension.
 */

/** Black or white, whichever reads better on a #rrggbb colour. */
export function textOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
  // The contrast with white against the contrast with near-black.
  return 1.05 / (luminance + 0.05) >= (luminance + 0.05) / 0.0526 ? "#ffffff" : "#111111";
}

/** Whether it's a colour the accent can be: #rrggbb. */
export function isAccent(value: string | null | undefined): value is string {
  return !!value && /^#[0-9a-f]{6}$/i.test(value);
}

/**
 * The CSS that sets the accent under `selector` (`:root, .dark` on a page; `:host, :host(.dark)` in a shadow root).
 * Empty for no accent (or a malformed one), leaving the built-in violet.
 */
export function accentCss(accent: string | null | undefined, selector: string): string {
  if (!isAccent(accent)) return "";
  const text = textOn(accent);
  return `${selector} { --primary: ${accent}; --primary-foreground: ${text}; --sidebar-primary: ${accent}; --sidebar-primary-foreground: ${text}; }`;
}

const STYLE_ID = "pinmeld-accent";

/** Sets the accent on a page (light and dark), or goes back to the built-in one for null. */
export function applyAccent(accent: string | null | undefined, doc: Document = document): void {
  const css = accentCss(accent, ":root, .dark");
  let style = doc.getElementById(STYLE_ID);
  if (!css) {
    style?.remove();
    return;
  }
  if (!style) {
    style = doc.createElement("style");
    style.id = STYLE_ID;
    doc.head.append(style);
  }
  style.textContent = css;
}
