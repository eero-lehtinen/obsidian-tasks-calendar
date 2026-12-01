import { describe, expect, it } from "vitest";
import { editorLinks, isWebLink, wikiLinkCompletion } from "../src/tasks/editor-link-syntax";

describe("task editor link syntax", () => {
  it("finds wiki link labels and targets, ignoring literal code and escaped openers", () => {
    const text = "🚀 [[Project#Status|Current status]] ![[Diagram.png]] `[[example]]` \\[[escaped]]";
    expect(editorLinks(text).map(({ start, end, target }) => [text.slice(start, end), target])).toEqual([
      ["Current status", "Project#Status"],
      ["Diagram.png", "Diagram.png"],
    ]);
  });

  it("finds inline links with nested parentheses, titles, and angle-bracket destinations", () => {
    const text =
      '[Ref](https://example.com/wiki/Link_(film) "Title") and [Note](<Note Name.md#Status>) and [Missing][ref]';
    expect(editorLinks(text).map(({ start, end, target }) => [text.slice(start, end), target])).toEqual([
      ["Ref", "https://example.com/wiki/Link_(film)"],
      ["Note", "Note Name.md#Status"],
    ]);
  });

  it("recognizes complete HTTP URLs", () => {
    expect(isWebLink("https://example.com/wiki/Link_(film)")).toBe(true);
    expect(isWebLink("http://localhost:3000")).toBe(true);
    expect(isWebLink("https://")).toBe(false);
    expect(isWebLink("https:///path")).toBe(false);
    expect(isWebLink("foo.md")).toBe(false);
  });

  it("replaces a link target through its existing closing brackets and keeps its alias", () => {
    const text = "See [[Project#Status|progress]] tomorrow";
    const completion = wikiLinkCompletion(text, text.indexOf("Status") + 2);
    expect(completion).toEqual({ start: 4, end: text.indexOf(" tomorrow"), query: "Project#St", alias: "progress" });
  });

  it("completes unfinished links without consuming following text", () => {
    const text = "See [[Pro tomorrow";
    expect(wikiLinkCompletion(text, text.indexOf(" tomorrow"))).toEqual({ start: 4, end: 9, query: "Pro" });
  });

  it("suppresses completion inside code, links' aliases, and escaped link syntax", () => {
    expect(wikiLinkCompletion("`[[Project`", 8)).toBeUndefined();
    expect(wikiLinkCompletion("[[Project|Alias]]", 14)).toBeUndefined();
    expect(wikiLinkCompletion("\\[[Project", 10)).toBeUndefined();
  });
});
