/** Longer markup than the host ever sends is not a mockup; it is refused rather than cut. */
export const PROTOTYPE_HTML_MAX = 32_000;

/**
 * The prototype frame's own policy: no script, no network, no forms, no base or frames. Styles
 * stay inline. The frame is also sandboxed with no permissions, so this is a second wall.
 */
export const PROTOTYPE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src 'none'; font-src 'none'; " +
  "media-src 'none'; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";

/** CSS that could load something, or hide such a thing behind an escape. */
const UNSAFE_CSS =
  /url\s*\(|image-set\s*\(|@import|@font-face|expression\s*\(|-moz-binding|behavior\s*:|\\/i;

/** Elements removed with everything inside them: they run, load, embed or hide raw text. */
const DROPPED_ELEMENTS = new Set([
  "script",
  "noscript",
  "template",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "portal",
  "fencedframe",
  "link",
  "meta",
  "base",
  "title",
  "head",
  "img",
  "picture",
  "source",
  "track",
  "video",
  "audio",
  "canvas",
  "map",
  "area",
  "xmp",
  "noembed",
  "noframes",
  "plaintext",
  "slot",
  "dialog",
]);

/** Elements kept. Any other HTML element is unwrapped: its children stay, the element goes. */
const KEPT_ELEMENTS = new Set([
  "div",
  "span",
  "p",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "footer",
  "main",
  "nav",
  "section",
  "article",
  "aside",
  "figure",
  "figcaption",
  "blockquote",
  "pre",
  "code",
  "kbd",
  "samp",
  "em",
  "strong",
  "b",
  "i",
  "u",
  "s",
  "small",
  "mark",
  "sub",
  "sup",
  "abbr",
  "time",
  "br",
  "hr",
  "ul",
  "ol",
  "li",
  "dl",
  "dt",
  "dd",
  "table",
  "caption",
  "colgroup",
  "col",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "details",
  "summary",
  "fieldset",
  "legend",
  "label",
  "input",
  "button",
  "select",
  "option",
  "optgroup",
  "textarea",
  "progress",
  "meter",
  "output",
  "style",
]);

const KEPT_ATTRIBUTES = new Set([
  "class",
  "id",
  "title",
  "role",
  "lang",
  "dir",
  "hidden",
  "tabindex",
  "style",
  "colspan",
  "rowspan",
  "scope",
  "headers",
  "span",
  "abbr",
  "open",
  "name",
  "value",
  "checked",
  "selected",
  "disabled",
  "readonly",
  "placeholder",
  "for",
  "min",
  "max",
  "low",
  "high",
  "optimum",
  "step",
  "multiple",
  "rows",
  "cols",
  "size",
  "maxlength",
  "minlength",
  "label",
  "type",
  "start",
  "reversed",
  "datetime",
  "popover",
  "popovertarget",
  "popovertargetaction",
]);

/** Inputs that only change what is on screen; file, image and submit ones are not. */
const INPUT_TYPES = new Set([
  "",
  "text",
  "search",
  "number",
  "range",
  "checkbox",
  "radio",
  "date",
  "time",
  "datetime-local",
  "month",
  "week",
  "email",
  "tel",
  "color",
]);

const HTML_NS = "http://www.w3.org/1999/xhtml";

const keepAttribute = (name: string, value: string) =>
  (KEPT_ATTRIBUTES.has(name) || /^(?:aria|data)-[a-z0-9-]+$/.test(name)) &&
  !(name === "style" && UNSAFE_CSS.test(value));

function cleanChildren(parent: ParentNode) {
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === 3) continue;
    if (node.nodeType !== 1) {
      node.parentNode?.removeChild(node);
      continue;
    }
    const element = node as Element;
    const tag = element.localName;
    if (element.namespaceURI !== HTML_NS || DROPPED_ELEMENTS.has(tag)) {
      element.remove();
      continue;
    }
    if (!KEPT_ELEMENTS.has(tag)) {
      cleanChildren(element);
      element.replaceWith(...element.childNodes);
      continue;
    }
    if (tag === "style") {
      const css = element.textContent ?? "";
      if (UNSAFE_CSS.test(css)) element.remove();
      else element.replaceChildren(css);
      continue;
    }
    if (tag === "input" && !INPUT_TYPES.has((element.getAttribute("type") ?? "").toLowerCase())) {
      element.remove();
      continue;
    }
    for (const { name, value } of Array.from(element.attributes)) {
      if (!keepAttribute(name.toLowerCase(), value)) element.removeAttribute(name);
    }
    if (tag === "button") element.setAttribute("type", "button");
    cleanChildren(element);
  }
}

/**
 * A static mockup the frame may show: only listed elements and attributes, inline CSS that loads
 * nothing, buttons that submit nothing. The host already stripped scripts, handlers and links;
 * this does it again against an allowlist. Empty when nothing is left or the markup is too long.
 */
export function sanitizePrototypeHtml(html: string): string {
  if (html.length > PROTOTYPE_HTML_MAX) return "";
  // A parsed document is inert: nothing in it runs or loads while it is cleaned.
  const document = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html");
  cleanChildren(document.body);
  return document.body.innerHTML.trim();
}

/** Theme variables as a `:root` rule; values cannot close the rule or the style element. */
export function prototypeThemeCss(theme: {
  readonly appearance: string;
  readonly variables: Readonly<Record<string, string>>;
}): string {
  const declarations = Object.entries(theme.variables)
    .filter(([name]) => /^--[a-z0-9-]+$/.test(name))
    .map(([name, value]) => `${name}:${value.replace(/[;{}<>\\]/g, "")};`)
    .join("");
  return `:root{color-scheme:${theme.appearance === "light" ? "light" : "dark"};${declarations}}`;
}

// The app's look for bare controls, so a mockup without its own CSS still reads as T3 Code.
const PROTOTYPE_BASE_CSS =
  "html{box-sizing:border-box;padding:12px;background:var(--background);color:var(--foreground);font-family:var(--font-sans);font-size:14px;line-height:1.5;-webkit-text-size-adjust:100%}" +
  "*,*::before,*::after{box-sizing:inherit}body{margin:0}code,kbd,pre,samp{font-family:var(--font-mono)}" +
  "h1,h2,h3,h4{margin:0 0 .5em;line-height:1.25}h1{font-size:1.25rem}h2{font-size:1.125rem}h3,h4{font-size:1rem}p{margin:0 0 .75em}" +
  "button,input,select,textarea{font:inherit;color:inherit}" +
  "button{cursor:pointer;border:1px solid var(--border);border-radius:calc(var(--radius) - 2px);background:var(--secondary);color:var(--secondary-foreground);padding:.25rem .75rem}" +
  "input:not([type=checkbox]):not([type=radio]):not([type=range]),select,textarea{border:1px solid var(--input);border-radius:calc(var(--radius) - 2px);background:transparent;padding:.25rem .5rem}" +
  "table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid var(--border);padding:.375rem .5rem;text-align:left;vertical-align:top}th{color:var(--muted-foreground);font-weight:500}" +
  "details{border:1px solid var(--border);border-radius:var(--radius);padding:.5rem .75rem;margin:.5rem 0}summary{cursor:pointer;font-weight:500}" +
  "[popover]{border:1px solid var(--border);border-radius:var(--radius);background:var(--popover);color:var(--popover-foreground);padding:.75rem}" +
  ":where(:focus-visible){outline:2px solid var(--ring);outline-offset:-2px}";

/** The whole document the sandboxed frame shows: its own policy first, then the theme, then the mockup. */
export function prototypeDocument(body: string, themeCss: string): string {
  return [
    "<!doctype html><html><head>",
    '<meta charset="utf-8">',
    `<meta http-equiv="Content-Security-Policy" content="${PROTOTYPE_CSP}">`,
    '<meta name="referrer" content="no-referrer">',
    `<style>${themeCss}${PROTOTYPE_BASE_CSS}</style>`,
    `</head><body>${body}</body></html>`,
  ].join("");
}
