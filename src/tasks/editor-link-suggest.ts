import { type App, Platform, prepareFuzzySearch, type TFile } from "obsidian";
import { type WikiLinkCompletion, wikiLinkCompletion } from "./editor-link-syntax";
import { editorPopoverBounds } from "./editor-popover";

const suggestionLimit = 12;

interface LinkSuggestion {
  file: TFile;
  label: string;
  subpath?: string;
}

function getSuggestions(app: App, sourcePath: string, query: string): LinkSuggestion[] {
  const hash = query.indexOf("#");
  if (hash < 0 && !query.trim()) {
    return app.vault
      .getMarkdownFiles()
      .slice(0, suggestionLimit)
      .map((file) => ({ file, label: file.basename }));
  }

  const search = prepareFuzzySearch(query.slice(hash + 1).trim());
  let candidates: LinkSuggestion[];
  if (hash < 0) {
    candidates = app.vault.getMarkdownFiles().map((file) => ({ file, label: file.basename }));
  } else {
    const path = query.slice(0, hash).trim();
    const file = path ? app.metadataCache.getFirstLinkpathDest(path, sourcePath) : app.vault.getFileByPath(sourcePath);
    if (!file) return [];
    candidates = (app.metadataCache.getFileCache(file)?.headings ?? []).map(({ heading }) => ({
      file,
      label: heading,
      subpath: `#${heading}`,
    }));
    if (!query.slice(hash + 1).trim()) return candidates.slice(0, suggestionLimit);
  }

  return candidates
    .map((item) => ({
      item,
      score: search(item.label)?.score ?? (!item.subpath ? search(item.file.path)?.score : undefined),
    }))
    .filter(({ score }) => score !== undefined)
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .slice(0, suggestionLimit)
    .map(({ item }) => item);
}

export function addLinkSuggestions(input: HTMLTextAreaElement, app: App, sourcePath: string): () => void {
  const doc = input.ownerDocument;
  const view = doc.defaultView ?? window;
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  const panel = doc.createElement("div");
  panel.className = "tasks-calendar-editor-link-suggestions";
  panel.id = `${input.id}-suggestions`;
  panel.setAttribute("popover", "manual");
  panel.setAttribute("role", "listbox");
  panel.setAttribute("aria-label", "Link suggestions");
  input.after(panel);
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-controls", panel.id);

  let active: WikiLinkCompletion | undefined;
  let suggestions: LinkSuggestion[] = [];
  let selected = 0;
  let dismissed = false;
  let composing = false;

  const context = (): WikiLinkCompletion | undefined =>
    input.selectionStart === input.selectionEnd ? wikiLinkCompletion(input.value, input.selectionStart) : undefined;

  const close = (): void => {
    input.removeAttribute("aria-activedescendant");
    if (panel.matches(":popover-open")) panel.hidePopover();
  };

  const position = (): void => {
    if (!panel.matches(":popover-open")) return;
    const viewport = view.visualViewport;
    const visible = {
      left: viewport?.offsetLeft ?? 0,
      top: viewport?.offsetTop ?? 0,
      width: viewport?.width ?? view.innerWidth,
      height: viewport?.height ?? view.innerHeight,
    };
    const anchor = input.getBoundingClientRect();
    const placement = Platform.isMobile ? "above" : "below";
    const size = editorPopoverBounds(anchor, visible, 0, placement);
    panel.style.width = `${size.width}px`;
    panel.style.maxHeight = `${Math.min(size.maxHeight, 240)}px`;
    const bounds = editorPopoverBounds(anchor, visible, panel.getBoundingClientRect().height, placement);
    panel.style.left = `${bounds.left}px`;
    panel.style.top = `${bounds.top}px`;
  };

  const selectRow = (index: number): void => {
    panel.children[selected]?.setAttribute("aria-selected", "false");
    selected = index;
    const row = panel.children[selected];
    if (!row) return;
    row.setAttribute("aria-selected", "true");
    input.setAttribute("aria-activedescendant", row.id);
    row.scrollIntoView({ block: "nearest" });
  };

  const accept = (item: LinkSuggestion): void => {
    const replacement = context();
    if (!replacement || replacement.start !== active?.start || replacement.query !== active.query) return;
    const link = app.fileManager.generateMarkdownLink(item.file, sourcePath, item.subpath, replacement.alias);
    input.dispatchEvent(new Event("beforeinput", { bubbles: true }));
    input.setRangeText(link, replacement.start, replacement.end, "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };

  const update = (): void => {
    const next = doc.activeElement === input && !composing ? context() : undefined;
    if (!next) {
      active = undefined;
      close();
      return;
    }
    if (next.start === active?.start && next.query === active.query) {
      if (!dismissed) position();
      return;
    }
    active = next;
    dismissed = false;
    suggestions = getSuggestions(app, sourcePath, next.query);
    if (!suggestions.length) {
      close();
      return;
    }
    panel.replaceChildren();
    for (const [index, item] of suggestions.entries()) {
      const row = panel.createDiv({
        cls: "tasks-calendar-editor-link-option",
        attr: { id: `${panel.id}-${index}`, role: "option", "aria-selected": "false" },
      });
      row.createDiv({ text: item.label });
      row.createDiv({ cls: "tasks-calendar-editor-link-path", text: item.file.path });
      row.addEventListener("pointerdown", (event) => {
        if (event.button === 0) event.preventDefault();
      });
      row.addEventListener("click", () => accept(item));
    }
    if (!panel.matches(":popover-open")) panel.showPopover();
    position();
    selectRow(0);
  };

  for (const type of ["input", "selectionchange", "keyup", "click"]) input.addEventListener(type, update, options);
  input.addEventListener("blur", update, options);
  input.addEventListener(
    "compositionstart",
    () => {
      composing = true;
      update();
    },
    options,
  );
  input.addEventListener(
    "compositionend",
    () => {
      composing = false;
      update();
    },
    options,
  );
  input.addEventListener(
    "keydown",
    (event) => {
      if (event.isComposing || !panel.matches(":popover-open")) return;
      if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      switch (event.key) {
        case "ArrowUp":
        case "ArrowDown": {
          const step = event.key === "ArrowDown" ? 1 : -1;
          selectRow((selected + step + suggestions.length) % suggestions.length);
          break;
        }
        case "Enter":
        case "Tab":
          accept(suggestions[selected]);
          break;
        case "Escape":
          dismissed = true;
          close();
          break;
        default:
          return;
      }
      event.preventDefault();
      event.stopPropagation();
    },
    options,
  );
  view.addEventListener("resize", position, options);
  doc.addEventListener("scroll", position, { ...options, capture: true });
  view.visualViewport?.addEventListener("resize", position, options);
  view.visualViewport?.addEventListener("scroll", position, options);

  return () => {
    listeners.abort();
    close();
  };
}
