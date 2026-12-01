import { type App, parseLinktext, resolveSubpath } from "obsidian";
import { type EditorLink, editorLinks, isWebLink } from "./editor-link-syntax";

function linkKind(app: App, sourcePath: string, link: EditorLink): "external" | "internal" | undefined {
  let target = link.target;
  if (link.syntax === "markdown") {
    if (isWebLink(target)) return "external";
    if (/^(?:[a-z][a-z\d+.-]*:|\/\/)/iu.test(target)) return;
    try {
      target = decodeURIComponent(target);
    } catch {
      // Vault filenames can contain a literal percent sign.
    }
  }
  const { path, subpath } = parseLinktext(target);
  const file = path ? app.metadataCache.getFirstLinkpathDest(path, sourcePath) : app.vault.getFileByPath(sourcePath);
  if (!file) return;
  if (subpath) {
    const cache = app.metadataCache.getFileCache(file);
    if (!cache || !resolveSubpath(cache, subpath)) return;
  }
  return "internal";
}

export function updateLinkHighlights(mirror: HTMLDivElement, app: App, sourcePath: string, text: string): void {
  const nodes = [];
  const document = mirror.ownerDocument;
  let offset = 0;
  for (const link of editorLinks(text)) {
    const kind = linkKind(app, sourcePath, link);
    if (!kind) continue;
    nodes.push(document.createTextNode(text.slice(offset, link.start)));
    const mark = document.createElement("span");
    mark.className = `tasks-calendar-editor-link-highlight is-${kind}`;
    mark.textContent = text.slice(link.start, link.end);
    nodes.push(mark);
    offset = link.end;
  }
  nodes.push(document.createTextNode(text.slice(offset)));
  mirror.replaceChildren(...nodes);
}
