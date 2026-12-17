import { describe, expect, it } from "vite-plus/test";

import { render } from "../../../test/render";
import { GROUP, groupSnapshot } from "../ai/jobRequests.testkit";
import { PROTOTYPE_CSP, PROTOTYPE_HTML_MAX, sanitizePrototypeHtml } from "./prototypeHtml";
import { LanGroupContentView } from "./LanGroupContentView";

// Each would run code, load something, leave the frame or send something if it survived.
const HOSTILE = [
  "<script>parent.postMessage('ran','*')</script>",
  "<img src=x onerror=\"parent.postMessage('ran','*')\">",
  '<a href="javascript:alert(1)">open</a>',
  '<a href="https://evil.example/track">open</a>',
  '<form action="https://evil.example"><input type="submit"></form>',
  '<button formaction="https://evil.example" onclick="alert(1)">go</button>',
  '<input type="file"><input type="image" src="https://evil.example/x.png">',
  '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
  '<svg><script>alert(1)</script><a xlink:href="javascript:alert(1)">x</a></svg>',
  '<math><mi xlink:href="javascript:alert(1)">x</mi></math>',
  '<meta http-equiv="refresh" content="0;url=https://evil.example">',
  '<base href="https://evil.example/"><link rel="stylesheet" href="https://evil.example/a.css">',
  "<style>@import 'https://evil.example/a.css';</style>",
  "<style>body{background:url(https://evil.example/p.png)}</style>",
  '<div style="background-image:url(https://evil.example/p.png)">x</div>',
  '<div style="background:u\\72l(https://evil.example/p.png)">x</div>',
  "<template><script>alert(1)</script></template>",
  '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></p></noscript>',
  "<textarea>&lt;/textarea&gt;&lt;img src=x onerror=alert(1)&gt;</textarea>",
  '<video poster="https://evil.example/p.png"></video><object data="https://evil.example"></object>',
  '<div popover id="p" onbeforetoggle="alert(1)">x</div>',
];

const LOADING_ELEMENTS = new Set(["script", "img", "iframe", "form", "meta", "base", "link", "a"]);
const LOADING_ATTRIBUTES =
  /^(?:on.*|href|src|srcset|srcdoc|action|formaction|poster|data|xlink:href)$/;
const LOADING_CSS = /url\s*\(|@import|\\/i;

/** What in the cleaned markup, parsed again as the frame parses it, could run, load or leave. */
function leaks(html: string): Array<string> {
  const document = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html");
  const found: Array<string> = [];
  for (const element of document.body.querySelectorAll("*")) {
    const tag = element.localName;
    if (element.namespaceURI !== "http://www.w3.org/1999/xhtml") found.push(`<${tag}> namespace`);
    if (LOADING_ELEMENTS.has(tag)) found.push(`<${tag}>`);
    if (tag === "style" && LOADING_CSS.test(element.textContent ?? "")) found.push("style sheet");
    if (tag === "input" && /^(?:file|image|submit)$/i.test(element.getAttribute("type") ?? "")) {
      found.push(`input ${element.getAttribute("type")}`);
    }
    if (tag === "button" && element.getAttribute("type") !== "button") found.push("submit button");
    for (const { name, value } of element.attributes) {
      if (LOADING_ATTRIBUTES.test(name)) found.push(`${tag}[${name}]`);
      if (name === "style" && LOADING_CSS.test(value)) found.push(`${tag}[style]`);
    }
  }
  return found;
}

describe("sanitizePrototypeHtml", () => {
  it.each(HOSTILE)("leaves nothing that runs, loads or leaves in %s", (html) => {
    expect(leaks(sanitizePrototypeHtml(html))).toEqual([]);
  });

  it("keeps a static mockup's layout, styles and controls that only change the screen", () => {
    const html =
      "<style>.tab{color:var(--primary)}</style>" +
      '<div class="tabs" role="tablist" aria-label="Views" data-x="1">' +
      '<input type="radio" name="t" id="a" checked><label for="a">A</label>' +
      '<details open><summary>More</summary><p style="color:red">Body</p></details>' +
      '<button type="submit" popovertarget="tip">Tip</button><div popover id="tip">Hi</div>' +
      '<table><tr><th scope="col">Name</th></tr></table></div>';
    const cleaned = sanitizePrototypeHtml(html);
    expect(cleaned).toContain("<style>.tab{color:var(--primary)}</style>");
    expect(cleaned).toContain('role="tablist" aria-label="Views" data-x="1"');
    expect(cleaned).toContain('<input type="radio" name="t" id="a" checked="">');
    expect(cleaned).toContain(
      '<details open=""><summary>More</summary><p style="color:red">Body</p>',
    );
    expect(cleaned).toContain('<button type="button" popovertarget="tip">Tip</button>');
    expect(cleaned).toContain('<th scope="col">Name</th>');
  });

  it("refuses markup longer than the host ever sends", () => {
    expect(sanitizePrototypeHtml(`<p>${"x".repeat(PROTOTYPE_HTML_MAX)}</p>`)).toBe("");
  });
});

it("shows a prototype in a frame with no permissions and its own policy", async () => {
  await using screen = await render(
    <LanGroupContentView
      groupId={GROUP}
      snapshot={groupSnapshot()}
      view={{
        kind: "prototype",
        title: "Export page",
        html: '<button onclick="alert(1)">Export</button><script>alert(1)</script>',
      }}
      onOpenBoard={() => undefined}
      expanded={false}
    />,
  );
  const frame = screen.container.querySelector("iframe");
  expect(frame?.getAttribute("title")).toBe("Export page");
  expect(frame?.getAttribute("sandbox")).toBe("");
  const document = frame?.getAttribute("srcdoc") ?? "";
  expect(document.indexOf(`content="${PROTOTYPE_CSP}"`)).toBeGreaterThan(-1);
  expect(document.indexOf("Content-Security-Policy")).toBeLessThan(document.indexOf("<body>"));
  expect(document).toContain('<button type="button">Export</button>');
  expect(document).not.toMatch(/<script|onclick/i);
});
