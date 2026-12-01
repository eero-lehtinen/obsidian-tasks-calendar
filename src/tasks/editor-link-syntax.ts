import { parser } from "@lezer/markdown";

const wikiLink = /!?\[\[([^[\]|\r\n]*)(?:\|([^[\]\r\n]*))?\]\]/uy;
const markdown = parser.configure({
  defineNodes: ["WikiLink"],
  parseInline: [
    {
      name: "WikiLink",
      before: "Link",
      parse(context, _next, position) {
        wikiLink.lastIndex = position - context.offset;
        const match = wikiLink.exec(context.text);
        if (!match) return -1;
        const end = position + match[0].length;
        context.addElement(context.elt("WikiLink", position, end));
        return end;
      },
    },
  ],
});

export interface EditorLink {
  start: number;
  end: number;
  target: string;
  syntax: "wiki" | "markdown";
}

export function editorLinks(text: string): EditorLink[] {
  const links: EditorLink[] = [];
  markdown.parse(text).iterate({
    enter(node) {
      if (node.name === "WikiLink") {
        wikiLink.lastIndex = node.from;
        const match = wikiLink.exec(text);
        const target = match?.[1].trim();
        if (match && target) {
          const label = match[2] || match[1];
          const start = match[2] ? node.to - 2 - label.length : node.from + match[0].indexOf("[[") + 2;
          links.push({ start, end: start + label.length, target, syntax: "wiki" });
        }
        return false;
      }
      if (node.name !== "Link") return;
      const url = node.node.getChild("URL");
      if (!url) return;
      const [openingBracket, closingBracket] = node.node.getChildren("LinkMark");
      if (!openingBracket || !closingBracket || openingBracket.to >= closingBracket.from) return false;
      const target = text
        .slice(url.from, url.to)
        .replace(/^<(.*)>$/u, "$1")
        .replace(/\\([\\()[\]<>])/gu, "$1");
      if (target) {
        links.push({ start: openingBracket.to, end: closingBracket.from, target, syntax: "markdown" });
      }
      return false;
    },
  });
  return links;
}

export function isWebLink(target: string): boolean {
  if (!/^https?:\/\/[^/\\\s]/iu.test(target)) return false;
  try {
    return new URL(target).hostname !== "";
  } catch {
    return false;
  }
}

export interface WikiLinkCompletion {
  start: number;
  end: number;
  query: string;
  alias?: string;
}

const literalNodes = new Set(["InlineCode", "FencedCode", "CodeBlock", "Escape", "HTMLTag", "HTMLBlock", "URL"]);

export function wikiLinkCompletion(text: string, caret: number): WikiLinkCompletion | undefined {
  const prefix = /\[\[([^[\]|\r\n]*)$/u.exec(text.slice(0, caret));
  if (!prefix || text[prefix.index - 1] === "[") return undefined;
  const node = markdown.parse(text).resolveInner(prefix.index, 1).cursor();
  do {
    if (literalNodes.has(node.name)) return undefined;
  } while (node.parent());
  const suffix = /^[^[\]|\r\n]*(?:\|([^[\]\r\n]*))?\]\]/u.exec(text.slice(caret));
  return {
    start: prefix.index,
    end: caret + (suffix?.[0].length ?? 0),
    query: prefix[1],
    ...(suffix?.[1] !== undefined ? { alias: suffix[1] } : {}),
  };
}
