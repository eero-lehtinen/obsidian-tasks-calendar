import { type App, Modal, setIcon } from "obsidian";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { sourceOffsetAtRenderedPosition, type TaskTextPosition } from "./editor-caret";
import { updateLinkHighlights } from "./editor-link-highlights";
import { addLinkSuggestions } from "./editor-link-suggest";
import { addTaskMetadata } from "./editor-metadata";
import { TaskEditorPreview } from "./editor-preview";
import { registerEditorUndo } from "./editor-undo";
import { parseTaskLine } from "./parser";
import {
  completionDateLabel,
  type TaskEditorModel,
  taskEditorModelFromLine,
  taskLineFromEditorModel,
} from "./task-editor-model";

interface TaskEditorOptions {
  mode: "create" | "edit";
  completedOpacity: number;
  sourcePath: string;
  source?: {
    line: number;
    open: () => Promise<void>;
    delete: () => Promise<boolean>;
  };
}

export function openTaskEditor(app: App, taskLine: string, options: TaskEditorOptions): Promise<string | null> {
  return new Promise((resolve) => {
    new TaskEditorModal(app, taskLine, options, resolve).open();
  });
}

class TaskEditorModal extends Modal {
  private readonly model: TaskEditorModel;
  private settled = false;
  private descriptionPreviewRoot: Root | undefined;
  private disposeMetadata: (() => void) | undefined;
  private disposeLinkSuggestions: (() => void) | undefined;

  constructor(
    app: App,
    taskLine: string,
    private readonly options: TaskEditorOptions,
    private readonly resolveResult: (result: string | null) => void,
  ) {
    super(app);
    this.model = taskEditorModelFromLine(taskLine);
  }

  override onOpen(): void {
    this.titleEl.setText(this.options.mode === "create" ? "Create task" : "Edit task");
    this.modalEl.addClass("tasks-calendar-editor-modal");
    this.contentEl.empty();

    const initialTaskLine = taskLineFromEditorModel(this.model);
    const form = this.contentEl.createEl("form", { cls: "tasks-calendar-editor" });
    const description = this.addDescription(form);
    const details = form.createDiv({ cls: "tasks-calendar-editor-details" });
    this.addCompletionDetails(details);
    this.addSourceLink(details);
    if (!details.hasChildNodes()) details.remove();
    const metadata = addTaskMetadata(form, this.model);
    this.disposeMetadata = () => metadata.dispose();
    this.scope.register(["Alt"], "d", () => {
      metadata.openCalendar();
      return false;
    });

    const actions = form.createDiv({ cls: "tasks-calendar-editor-actions" });
    this.addDeleteAction(actions);
    const buttons = actions.createDiv({ cls: "tasks-calendar-editor-save-actions" });
    const cancel = buttons.createEl("button", {
      attr: { type: "button" },
      cls: "tasks-calendar-editor-cancel",
      text: "Cancel",
    });
    const apply = buttons.createEl("button", {
      attr: { type: "submit" },
      cls: "tasks-calendar-editor-save",
      text: "Save",
    });
    const validate = (): void => {
      const result = metadata.validate();
      const taskLine = taskLineFromEditorModel({
        ...this.model,
        description: description.value,
        due: result.due,
        recurrence: result.recurrence,
      });
      const unchanged = this.options.mode === "edit" && taskLine === initialTaskLine;
      apply.disabled = description.value.trim().length === 0 || !result.valid || unchanged;
      apply.toggleClass("mod-cta", !apply.disabled);
    };
    form.addEventListener("input", validate);
    form.addEventListener("change", validate);
    cancel.addEventListener("click", () => this.close());
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      validate();
      if (apply.disabled) return;
      const result = metadata.validate();
      this.model.description = description.value;
      this.model.recurrence = result.recurrence;
      this.model.due = result.due;
      this.finish(taskLineFromEditorModel(this.model));
    });
    validate();
    registerEditorUndo(form, description, metadata, this.model);
  }

  override onClose(): void {
    this.disposeLinkSuggestions?.();
    this.disposeLinkSuggestions = undefined;
    this.disposeMetadata?.();
    this.disposeMetadata = undefined;
    this.descriptionPreviewRoot?.unmount();
    this.descriptionPreviewRoot = undefined;
    this.contentEl.empty();
    this.finish(null);
  }

  private addDescription(form: HTMLFormElement): HTMLTextAreaElement {
    const section = form.createEl("section", { cls: "tasks-calendar-editor-description" });
    const preview = section.createDiv({
      cls: "tasks-calendar-editor-preview",
    });
    const taskPreview = preview.createDiv();
    this.descriptionPreviewRoot = createRoot(taskPreview);
    const sourcePath = this.options.sourcePath;
    const editing = section.createDiv({ cls: "tasks-calendar-editor-description-editing" });
    const highlights = editing.createDiv({
      cls: "tasks-calendar-editor-link-highlights",
      attr: { "aria-hidden": "true" },
    });
    const input = editing.createEl("textarea", {
      attr: {
        "aria-label": "Task description",
        id: "tasks-calendar-editor-description",
        placeholder: "Task",
        rows: "1",
      },
      text: this.model.description,
    });
    input.value = this.model.description;
    const resizeInput = (): void => {
      const title = preview.querySelector<HTMLElement>(".tasks-calendar-task-title");
      if (!title || editing.hidden) return;
      const sectionRect = section.getBoundingClientRect();
      const titleRect = title.getBoundingClientRect();
      editing.style.left = `${titleRect.left - sectionRect.left}px`;
      editing.style.top = `${titleRect.top - sectionRect.top}px`;
      editing.style.width = `${titleRect.width}px`;
      input.style.height = "0px";
      const border =
        parseFloat(getComputedStyle(input).borderTopWidth) + parseFloat(getComputedStyle(input).borderBottomWidth);
      const height = input.scrollHeight + border;
      input.style.height = `${height}px`;
      title.style.height = `${height}px`;
    };
    const beginEditing = (position?: TaskTextPosition): void => {
      const title = preview.querySelector<HTMLElement>(".tasks-calendar-task-title");
      if (!title) {
        if (section.isConnected) window.requestAnimationFrame(() => beginEditing(position));
        return;
      }
      editing.hidden = false;
      preview.addClass("is-editing");
      title.setAttribute("aria-hidden", "true");
      title.tabIndex = -1;
      resizeInput();
      updateLinkHighlights(highlights, this.app, sourcePath, input.value);
      input.focus({ preventScroll: true });
      const offset = position ? sourceOffsetAtRenderedPosition(input.value, position) : input.value.length;
      input.setSelectionRange(offset, offset);
    };
    editing.hidden = true;
    input.addEventListener("input", () => {
      resizeInput();
      updateLinkHighlights(highlights, this.app, sourcePath, input.value);
    });
    input.addEventListener("scroll", () => {
      highlights.scrollTop = input.scrollTop;
      highlights.scrollLeft = input.scrollLeft;
    });
    input.addEventListener("blur", () => {
      editing.hidden = true;
      preview.removeClass("is-editing");
      const title = preview.querySelector<HTMLElement>(".tasks-calendar-task-title");
      if (title) {
        title.style.height = "";
        title.removeAttribute("aria-hidden");
        title.tabIndex = 0;
      }
    });
    const updatePreview = (): void => {
      const recurrence = form.querySelector<HTMLInputElement>("#tasks-calendar-editor-recurs")?.value;
      const task = parseTaskLine(
        taskLineFromEditorModel({
          ...this.model,
          description: input.value,
          recurrence: recurrence ?? this.model.recurrence,
        }),
        sourcePath,
        this.options.source?.line ?? 0,
      );
      if (!task) return;
      this.descriptionPreviewRoot?.render(
        createElement(TaskEditorPreview, {
          app: this.app,
          completedOpacity: this.options.completedOpacity,
          task,
          onCompletionChange: (completed: boolean) => {
            this.model.status = completed ? "x" : " ";
            form.dispatchEvent(new Event("change", { bubbles: true }));
          },
          onEdit: beginEditing,
        }),
      );
    };
    form.addEventListener("input", updatePreview);
    form.addEventListener("change", updatePreview);
    updatePreview();
    if (this.options.mode === "create") window.setTimeout(beginEditing, 0);
    this.disposeLinkSuggestions = addLinkSuggestions(input, this.app, sourcePath);
    input.addEventListener("keydown", (event) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        input.blur();
        preview.querySelector<HTMLElement>(".tasks-calendar-task-title")?.focus();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        input.blur();
        preview.querySelector<HTMLElement>(".tasks-calendar-task-title")?.focus();
      }
    });
    return input;
  }

  private addCompletionDetails(parent: HTMLElement): void {
    if (!this.model.done && !this.model.completionTime) return;

    const timestamp = [completionDateLabel(this.model.done), this.model.completionTime].filter(Boolean).join(" at ");
    const details = parent.createDiv({ cls: "tasks-calendar-editor-completion-details" });
    setIcon(details, "check-check");
    details.createSpan({ text: `Completed ${timestamp}` });
  }

  private addSourceLink(parent: HTMLElement): void {
    const source = this.options.source;
    if (!source) return;
    const { sourcePath } = this.options;

    const sourceLink = parent.createEl("a", {
      attr: { "aria-label": `Open ${sourcePath} at line ${source.line}`, href: "#" },
      cls: "tasks-calendar-editor-source",
    });
    setIcon(sourceLink, "file-text");
    sourceLink.createSpan({ text: `${sourcePath} · line ${source.line}` });
    sourceLink.addEventListener("click", (event) => {
      event.preventDefault();
      this.close();
      void source.open();
    });
  }

  private addDeleteAction(actions: HTMLElement): void {
    const source = this.options.source;
    if (!source) return;
    const deleteButton = actions.createEl("button", {
      attr: { type: "button" },
      cls: "tasks-calendar-editor-delete",
      text: "Delete task",
    });
    deleteButton.type = "button";
    deleteButton.addEventListener("click", (event) => {
      event.preventDefault();
      void confirmTaskDeletion(this.app).then((confirmed) => {
        if (!confirmed) return;
        deleteButton.disabled = true;
        deleteButton.setText("Deleting…");
        void source.delete().then((deleted) => {
          if (deleted) {
            this.close();
            return;
          }
          deleteButton.disabled = false;
          deleteButton.setText("Delete task");
        });
      });
    });
  }

  private finish(result: string | null): void {
    if (this.settled) return;
    this.settled = true;
    this.resolveResult(result);
    if (result !== null) this.close();
  }
}

function confirmTaskDeletion(app: App): Promise<boolean> {
  return new Promise((resolve) => new DeleteTaskConfirmationModal(app, resolve).open());
}

class DeleteTaskConfirmationModal extends Modal {
  private settled = false;

  constructor(
    app: App,
    private readonly resolveResult: (confirmed: boolean) => void,
  ) {
    super(app);
  }

  override onOpen(): void {
    this.titleEl.setText("Delete task?");
    this.contentEl.createEl("p", { text: "This will remove the task from its source note." });
    const actions = this.contentEl.createDiv({ cls: "tasks-calendar-editor-confirm-actions" });
    const cancel = actions.createEl("button", { attr: { type: "button" }, text: "Cancel" });
    cancel.type = "button";
    const remove = actions.createEl("button", {
      attr: { type: "button" },
      cls: "mod-warning",
      text: "Delete",
    });
    remove.type = "button";
    cancel.addEventListener("click", () => this.close());
    remove.addEventListener("click", () => this.finish(true));
    window.setTimeout(() => cancel.focus({ preventScroll: true }), 0);
  }

  override onClose(): void {
    this.contentEl.empty();
    this.finish(false);
  }

  private finish(confirmed: boolean): void {
    if (this.settled) return;
    this.settled = true;
    this.resolveResult(confirmed);
    if (confirmed) this.close();
  }
}
