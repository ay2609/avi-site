import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, ensureSyntaxTree, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import {
  Annotation,
  Compartment,
  EditorSelection,
  EditorState,
  type Extension,
  Prec,
  RangeSetBuilder,
  StateField,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  keymap,
} from "@codemirror/view";
import { tags } from "@lezer/highlight";

import { isPicture } from "./images";

/**
 * The writing surface: CodeMirror 6 set up to disappear. The text is Markdown,
 * styled as it's typed the way iA Writer does it — the marks stay but go dim,
 * `# ` lines are set as the published title and headings are, `**bold**` is
 * bold — in the same fonts and sizes as the published post (log.css), so what
 * you see is close to what's printed. No gutter, no line numbers, no active
 * line. A picture line (`![](url)`) shows the picture under it.
 *
 * Typewriter scrolling (the caret's line held near the middle while you type)
 * and focus (every paragraph but the caret's dimmed) are extensions in their
 * own compartments, so the menu can switch them without rebuilding anything.
 */

const TEXT = 'var(--font-text), Georgia, "Times New Roman", serif';
const SERIF = 'var(--font-serif), Georgia, "Times New Roman", serif';
const MONO = 'var(--font-mono), ui-monospace, "SFMono-Regular", monospace';

/** Marks a transaction that loads or swaps text rather than the writer typing it. */
export const external = Annotation.define<boolean>();

/** What the editor tells the page it's wrapped in. */
export interface Hooks {
  /** The writer changed the text. */
  onDoc(): void;
  /** Pictures were pasted or dropped (`at` is where, for a drop). True if taken. */
  onFiles(files: File[], at: number | null): boolean;
}

export interface Modes {
  typewriter: boolean;
  focus: boolean;
}

const typewriterSlot = new Compartment();
const focusSlot = new Compartment();

export function createState(doc: string, caret: number | undefined, modes: Modes, hooks: Hooks): EditorState {
  const anchor = Math.max(0, Math.min(caret ?? doc.length, doc.length));
  return EditorState.create({
    doc,
    selection: { anchor },
    extensions: [
      Prec.highest(keymap.of([{ key: "Enter", run: leaveQuote }])),
      keymap.of([
        { key: "Mod-b", run: toggleStars(2), preventDefault: true },
        { key: "Mod-i", run: toggleStars(1), preventDefault: true },
        { key: "Mod-k", run: makeLink, preventDefault: true },
      ]),
      markdown({ base: markdownLanguage }),
      history(),
      keymap.of([...historyKeymap, ...defaultKeymap]),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({
        spellcheck: "true",
        autocorrect: "on",
        autocapitalize: "sentences",
        "aria-label": "Writing",
      }),
      syntaxHighlighting(markStyle),
      theme,
      structure,
      pictures,
      scrollerClicks,
      EditorView.domEventHandlers({
        paste(event) {
          const files = picturesIn(event.clipboardData);
          if (!files.length) return false;
          event.preventDefault();
          return hooks.onFiles(files, null);
        },
        drop(event, view) {
          const files = picturesIn(event.dataTransfer);
          if (!files.length) return false;
          event.preventDefault();
          return hooks.onFiles(files, view.posAtCoords({ x: event.clientX, y: event.clientY }));
        },
        dragover(event) {
          if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
          return false;
        },
      }),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !u.transactions.some((t) => t.annotation(external))) hooks.onDoc();
      }),
      typewriterSlot.of(modes.typewriter ? typewriter : []),
      focusSlot.of(modes.focus ? focusMode : []),
    ],
  });
}

export function setModes(view: EditorView, modes: Modes): void {
  view.dispatch({
    effects: [
      typewriterSlot.reconfigure(modes.typewriter ? typewriter : []),
      focusSlot.reconfigure(modes.focus ? focusMode : []),
    ],
  });
}

function picturesIn(data: DataTransfer | null): File[] {
  return data ? Array.from(data.files).filter(isPicture) : [];
}

// --- Look -------------------------------------------------------------------

/**
 * Markdown's own marks are dim, its words keep the page's ink. Later rules win
 * over earlier ones where a span carries several tags (the dashes of a link
 * are both "link" and "mark"), so the marks come last.
 */
const markStyle = HighlightStyle.define([
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: tags.quote, fontStyle: "italic" },
  { tag: tags.link, textDecoration: "underline dashed 1px var(--dim)", textUnderlineOffset: "0.22em" },
  { tag: tags.monospace, class: "cm-code" },
  { tag: [tags.processingInstruction, tags.url, tags.contentSeparator, tags.labelName], color: "var(--dim)", textDecoration: "none" },
]);

const theme = EditorView.theme({
  "&": { height: "100%", color: "var(--bone)", backgroundColor: "transparent", fontSize: "1.125rem" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: TEXT,
    lineHeight: "1.65",
    overflowX: "hidden",
    overflowY: "auto",
    overscrollBehavior: "contain",
    scrollbarWidth: "none",
  },
  ".cm-scroller::-webkit-scrollbar": { display: "none" },
  // The column: the site's body measure, 16px gutters, a fifth of the screen above the first line and room under the
  // last to carry it to the middle.
  ".cm-content": {
    flex: "1 1 auto",
    width: "100%",
    maxWidth: "calc(36rem + 32px)",
    margin: "0 auto",
    padding: "20vh 16px 62vh",
    caretColor: "var(--bone)",
  },
  ".cm-line": { padding: "0", transition: "opacity 0.25s" },
  ".cm-line::selection, .cm-line ::selection": {
    background: "color-mix(in srgb, var(--bone) 24%, transparent)",
    color: "inherit",
  },
  ".cm-cursor": { borderLeftColor: "var(--bone)" },

  // Lines.
  ".cm-h1": {
    fontFamily: SERIF,
    fontSize: "clamp(2rem, 7vw, 3rem)",
    fontWeight: "400",
    lineHeight: "0.95",
    letterSpacing: "-0.02em",
    paddingBottom: "0.35em",
  },
  ".cm-h2": {
    fontFamily: SERIF,
    fontSize: "1.9rem",
    fontWeight: "400",
    lineHeight: "1.05",
    letterSpacing: "-0.01em",
    paddingTop: "0.5em",
    paddingBottom: "0.1em",
  },
  ".cm-h3": {
    fontFamily: MONO,
    fontSize: "11px",
    fontWeight: "300",
    lineHeight: "1.6",
    textTransform: "uppercase",
    letterSpacing: "0.12em",
    paddingTop: "0.9em",
  },
  ".cm-blank": { lineHeight: "1.1" },
  ".cm-fence": {
    fontFamily: MONO,
    fontWeight: "300",
    fontSize: "0.85rem",
    lineHeight: "1.55",
    background: "var(--panel)",
    padding: "0 1rem",
    tabSize: "4",
  },
  ".cm-fence-first": { borderTop: "1px dashed var(--rule)", paddingTop: "0.8rem" },
  ".cm-fence-last": { borderBottom: "1px dashed var(--rule)", paddingBottom: "0.8rem" },
  ".cm-lm": { display: "inline-block", width: "1.4em", textIndent: "0" },
  ".cm-picline": { fontFamily: MONO, fontWeight: "300", fontSize: "11px", color: "var(--dim)", letterSpacing: "0.04em" },
  ".cm-dim": { opacity: "0.3" },
  ".cm-code": { fontFamily: MONO, fontWeight: "300", fontSize: "0.85em", background: "var(--panel)", padding: "0.1em 0.3em" },
  ".cm-fence .cm-code": { fontSize: "1em", background: "none", padding: "0" },

  // The title's prompt, until there's a title.
  ".cm-title-ph": { color: "var(--dim)", opacity: "0.55", pointerEvents: "none" },

  // A picture under its line.
  ".cm-picture": { padding: "0.9rem 0 0.4rem" },
  ".cm-picture img": { display: "block", maxWidth: "100%", maxHeight: "60vh", width: "auto", height: "auto", objectFit: "contain" },
  ".cm-picture-miss": {
    padding: "0.9rem 0 0.4rem",
    fontFamily: MONO,
    fontSize: "10px",
    letterSpacing: "0.18em",
    textTransform: "uppercase",
    color: "var(--dim)",
  },
});

// --- Structure: classes on lines the grammar can't give a span ----------------------------------------------------

const LIST = /^(\s*)([-*+]|\d{1,3}[.)])(\s+|$)/;
const PICTURE = /^!\[([^\]]*)\]\(\s*([^)\s]*)(?:\s+"[^"]*")?\s*\)\s*$/;

class Placeholder extends WidgetType {
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-title-ph";
    el.textContent = "Title";
    return el;
  }
  eq() {
    return true;
  }
  ignoreEvent() {
    return true;
  }
}

function buildStructure(view: EditorView): DecorationSet {
  const { state } = view;
  const doc = state.doc;
  const tree = ensureSyntaxTree(state, view.viewport.to, 30) ?? syntaxTree(state);
  const lineClass = new Map<number, string[]>();
  const fenced = new Set<number>();
  const add = (n: number, c: string) => {
    const have = lineClass.get(n);
    if (have) have.push(c);
    else lineClass.set(n, [c]);
  };
  const span = (from: number, to: number, fn: (n: number, first: boolean, last: boolean) => void) => {
    const a = doc.lineAt(from).number;
    const b = doc.lineAt(Math.min(to, doc.length)).number;
    for (let n = a; n <= b; n++) fn(n, n === a, n === b);
  };
  for (const { from, to } of view.visibleRanges) {
    tree.iterate({
      from,
      to,
      enter(node) {
        switch (node.name) {
          case "ATXHeading1":
            add(doc.lineAt(node.from).number, "cm-h1");
            break;
          case "ATXHeading2":
            add(doc.lineAt(node.from).number, "cm-h2");
            break;
          case "ATXHeading3":
            add(doc.lineAt(node.from).number, "cm-h3");
            break;
          case "FencedCode":
          case "CodeBlock":
            span(node.from, node.to, (n, first, last) => {
              fenced.add(n);
              add(n, "cm-fence");
              if (first) add(n, "cm-fence-first");
              if (last) add(n, "cm-fence-last");
            });
            break;
        }
      },
    });
  }

  const b = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    let pos = from;
    while (pos <= to) {
      const line = doc.lineAt(pos);
      const classes = [...(lineClass.get(line.number) ?? [])];
      const text = line.text;
      const plain = !fenced.has(line.number);
      if (plain && text.trim() === "") classes.push("cm-blank");
      const list = plain ? LIST.exec(text) : null;
      const picture = plain && PICTURE.test(text);
      if (picture) classes.push("cm-picline");
      let style: string | undefined;
      if (list) {
        // A hanging indent: wrapped lines line up under the words, not under the bullet.
        style = `padding-left:${(1.4 + 0.24 * list[1].length).toFixed(2)}em;text-indent:-1.4em`;
      }
      if (classes.length || style) {
        b.add(line.from, line.from, Decoration.line({ class: classes.join(" "), attributes: style ? { style } : undefined }));
      }
      if (list && list[3]) {
        const at = line.from + list[1].length;
        b.add(at, at + list[2].length + 1, Decoration.mark({ class: "cm-lm" }));
      }
      if (line.number === 1 && /^#?\s*$/.test(text)) {
        b.add(line.to, line.to, Decoration.widget({ widget: new Placeholder(), side: 1 }));
      }
      pos = line.to + 1;
    }
  }
  return b.finish();
}

const structure = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildStructure(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        this.decorations = buildStructure(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

// --- Pictures ---------------------------------------------------------------------------------------------------

class PictureWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
  ) {
    super();
  }
  eq(other: PictureWidget) {
    return other.src === this.src && other.alt === this.alt;
  }
  get estimatedHeight() {
    return 260;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("div");
    wrap.className = "cm-picture";
    const img = new Image();
    img.alt = this.alt;
    img.draggable = false;
    img.addEventListener("load", () => view.requestMeasure());
    img.addEventListener("error", () => {
      wrap.className = "cm-picture-miss";
      wrap.textContent = "Picture unavailable";
      view.requestMeasure();
    });
    img.src = this.src;
    wrap.append(img);
    return wrap;
  }
  ignoreEvent() {
    return true;
  }
}

function buildPictures(state: EditorState): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n);
    if (line.length < 6 || line.text.charCodeAt(0) !== 33) continue;
    const m = PICTURE.exec(line.text);
    if (!m || !/^(\/|https?:)/.test(m[2])) continue;
    b.add(line.to, line.to, Decoration.widget({ widget: new PictureWidget(m[2], m[1]), block: true, side: 1 }));
  }
  return b.finish();
}

const pictures = StateField.define<DecorationSet>({
  create: buildPictures,
  update: (value, tr) => (tr.docChanged ? buildPictures(tr.state) : value),
  provide: (f) => EditorView.decorations.from(f),
});

/**
 * Puts a picture's Markdown on a line of its own at the caret (or at `at`,
 * for a drop), with the blank lines around it a paragraph needs, and leaves
 * the caret after it. The first line is the title, so a picture aimed at it
 * goes below it instead.
 */
export function placePicture(view: EditorView, md: string, at: number | null): void {
  const { doc } = view.state;
  let pos = at ?? view.state.selection.main.head;
  if (doc.lineAt(pos).number === 1) pos = doc.line(1).to;
  const line = doc.lineAt(pos);
  const left = line.text.slice(0, pos - line.from);
  const right = line.text.slice(pos - line.from);
  const prevText = line.number > 1 ? doc.line(line.number - 1).text : "";
  const nextText = line.number < doc.lines ? doc.line(line.number + 1).text : null;
  const before = left.trim() ? "\n\n" : line.number > 1 && prevText.trim() ? "\n" : "";
  const after = right.trim() ? "\n\n" : nextText === null ? "\n\n" : nextText.trim() ? "\n" : "";
  const insert = before + md + after;
  view.dispatch({
    changes: { from: pos, insert },
    selection: { anchor: pos + insert.length },
    scrollIntoView: true,
    userEvent: "input.paste",
  });
}

/** Swaps an upload's placeholder for its picture (or for nothing, if it failed), wherever it has got to. */
export function resolvePicture(view: EditorView, placeholder: string, replacement: string): void {
  const at = view.state.doc.toString().indexOf(placeholder);
  if (at < 0) return;
  view.dispatch({ changes: { from: at, to: at + placeholder.length, insert: replacement }, userEvent: "input.paste" });
}

// --- Clicks in the margins ------------------------------------------------------------------------------------------

/** The column is narrower than the window: a click beside it still puts the caret in, at the line it's level with. */
const scrollerClicks = ViewPlugin.fromClass(
  class {
    private handler: (e: MouseEvent) => void;
    constructor(private view: EditorView) {
      this.handler = (e) => {
        if (e.target !== view.scrollDOM || e.button !== 0) return;
        e.preventDefault();
        const box = view.contentDOM.getBoundingClientRect();
        const x = Math.min(Math.max(e.clientX, box.left + 1), box.right - 1);
        const pos = view.posAtCoords({ x, y: e.clientY }, false);
        view.focus();
        view.dispatch({ selection: { anchor: pos } });
      };
      view.scrollDOM.addEventListener("mousedown", this.handler);
    }
    destroy() {
      this.view.scrollDOM.removeEventListener("mousedown", this.handler);
    }
  },
);

// --- Typewriter -----------------------------------------------------------------------------------------------------

/** Where the caret's line sits, as a share of the window's height. */
const CARET_AT = 0.45;

/** The scrollTop that puts the caret's line at CARET_AT, or null if the caret isn't drawn. */
function caretGoal(view: EditorView): number | null {
  const c = view.coordsAtPos(view.state.selection.main.head);
  if (!c) return null;
  const el = view.scrollDOM;
  const box = el.getBoundingClientRect();
  const goal = el.scrollTop + (c.top + c.bottom) / 2 - (box.top + box.height * CARET_AT);
  return Math.max(0, Math.min(goal, el.scrollHeight - el.clientHeight));
}

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Typing or moving by keyboard glides the caret's line back to CARET_AT; a
 * click or a tap never moves the page under the finger. The glide is a short
 * ease (it re-aims on every keystroke, so held keys stay smooth), instant for
 * a long jump and with reduced motion.
 */
class TypewriterPlugin {
  private keyAt = 0;
  private frame = 0;
  private goal = 0;
  private onKey = () => {
    this.keyAt = performance.now();
  };

  constructor(private view: EditorView) {
    // In the capture phase: the keymap that handles an arrow key would otherwise end the event before a handler of ours.
    view.dom.addEventListener("keydown", this.onKey, true);
  }

  update(u: ViewUpdate) {
    const typed = u.docChanged && !u.transactions.every((t) => t.annotation(external));
    const moved = u.selectionSet && performance.now() - this.keyAt < 250;
    if (typed || moved) {
      this.view.requestMeasure({
        key: this,
        read: caretGoal,
        write: (goal) => goal !== null && this.glide(goal),
      });
    }
  }

  glide(goal: number) {
    const el = this.view.scrollDOM;
    const diff = goal - el.scrollTop;
    if (Math.abs(diff) < 1) return;
    if (reduced() || Math.abs(diff) > el.clientHeight) {
      el.scrollTop = goal;
      return;
    }
    this.goal = goal;
    if (this.frame) return;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(now - last, 50);
      last = now;
      const rest = this.goal - el.scrollTop;
      if (Math.abs(rest) < 0.5) {
        el.scrollTop = this.goal;
        this.frame = 0;
        return;
      }
      el.scrollTop += rest * (1 - Math.exp(-dt / 70));
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }

  destroy() {
    this.view.dom.removeEventListener("keydown", this.onKey, true);
    cancelAnimationFrame(this.frame);
  }
}

const typewriter: Extension = ViewPlugin.fromClass(TypewriterPlugin);

/** Brings the caret's line to the typewriter's mark (or the middle) at once: on opening a draft, or after a reload. */
export function centerCaret(view: EditorView, typewriterOn: boolean): void {
  view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head, { y: "center" }) });
  if (!typewriterOn) return;
  view.requestMeasure({
    read: caretGoal,
    write: (goal) => {
      if (goal !== null) view.scrollDOM.scrollTop = goal;
    },
  });
}

// --- Focus ------------------------------------------------------------------------------------------------------------

/** Every line outside the caret's paragraph dims, as the title and the rest of the page fall away. */
const focusMode: Extension = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.viewportChanged) this.decorations = this.build(u.view);
    }
    build(view: EditorView): DecorationSet {
      const { doc, selection } = view.state;
      let here = doc.lineAt(selection.main.head);
      // On a blank line between paragraphs the one after it is lit; on the blank line a new paragraph starts from, none is.
      while (here.text.trim() === "" && here.number < doc.lines && doc.line(here.number + 1).text.trim() === "") {
        here = doc.line(here.number + 1);
      }
      if (here.text.trim() === "" && here.number < doc.lines) here = doc.line(here.number + 1);
      let first = here.number;
      let last = here.number;
      // Inside a ``` block the whole block is lit, fences included, blank lines and all: it's one thing, not paragraphs.
      const code = fencedCodeAt(view.state, selection.main.head);
      if (code) {
        first = doc.lineAt(code.from).number;
        last = doc.lineAt(code.to).number;
      } else if (here.text.trim() !== "") {
        while (first > 1 && doc.line(first - 1).text.trim() !== "") first--;
        while (last < doc.lines && doc.line(last + 1).text.trim() !== "") last++;
        // A paragraph that runs into a code block (no blank line between) takes the whole block with it.
        for (const at of [doc.line(first).from, doc.line(last).to]) {
          const block = fencedCodeAt(view.state, at);
          if (block) {
            first = Math.min(first, doc.lineAt(block.from).number);
            last = Math.max(last, doc.lineAt(block.to).number);
          }
        }
      }
      const dim = Decoration.line({ class: "cm-dim" });
      const b = new RangeSetBuilder<Decoration>();
      for (const { from, to } of view.visibleRanges) {
        for (let pos = from; pos <= to; ) {
          const line = doc.lineAt(pos);
          if (line.number < first || line.number > last) b.add(line.from, line.from, dim);
          pos = line.to + 1;
        }
      }
      return b.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

/** The fenced code block (``` … ```) around `pos`, if there is one. */
function fencedCodeAt(state: EditorState, pos: number): { from: number; to: number } | null {
  const tree = ensureSyntaxTree(state, pos, 50) ?? syntaxTree(state);
  for (const side of [1, -1] as const) {
    for (let node: ReturnType<typeof tree.resolveInner> | null = tree.resolveInner(pos, side); node; node = node.parent) {
      if (node.name === "FencedCode") return { from: node.from, to: node.to };
    }
  }
  return null;
}

// --- Keys -------------------------------------------------------------------------------------------------------------

/** Enter on a quote line with nothing after its `>` ends the quote, as it ends a list (the Markdown keymap only does that for lists). */
function leaveQuote(view: EditorView): boolean {
  const { state } = view;
  const sel = state.selection.main;
  if (!sel.empty) return false;
  const line = state.doc.lineAt(sel.head);
  if (sel.head !== line.to || !/^\s*(>\s*)+$/.test(line.text)) return false;
  view.dispatch({ changes: { from: line.from, to: line.to }, selection: { anchor: line.from }, userEvent: "delete" });
  return true;
}

/** ⌘B and ⌘I: wrap the selection in `**` or `*`, or take them off again if they're already round it. */
function toggleStars(n: 1 | 2) {
  return (view: EditorView): boolean => {
    const { doc } = view.state;
    const run = (from: number, step: 1 | -1) => {
      let k = 0;
      while (doc.sliceString(step > 0 ? from + k : from - k - 1, step > 0 ? from + k + 1 : from - k) === "*") k++;
      return k;
    };
    const tr = view.state.changeByRange((range) => {
      const before = run(range.from, -1);
      const after = run(range.to, 1);
      const on = Math.min(before, after);
      const has = n === 2 ? on >= 2 : on % 2 === 1;
      if (has) {
        return {
          changes: [
            { from: range.from - n, to: range.from },
            { from: range.to, to: range.to + n },
          ],
          range: EditorSelection.range(range.anchor - n, range.head - n),
        };
      }
      const mark = "*".repeat(n);
      return {
        changes: [
          { from: range.from, insert: mark },
          { from: range.to, insert: mark },
        ],
        range: EditorSelection.range(range.anchor + n, range.head + n),
      };
    });
    view.dispatch(tr, { userEvent: "input.format", scrollIntoView: true });
    return true;
  };
}

/**
 * ⌘K: the selection becomes a link's words and the caret lands in its
 * brackets, ready for the address; with a pasted address selected, the caret
 * goes in the words instead.
 */
function makeLink(view: EditorView): boolean {
  const tr = view.state.changeByRange((range) => {
    const text = view.state.sliceDoc(range.from, range.to);
    if (/^https?:\/\/\S+$/.test(text)) {
      return {
        changes: { from: range.from, to: range.to, insert: `[](${text})` },
        range: EditorSelection.cursor(range.from + 1),
      };
    }
    return {
      changes: { from: range.from, to: range.to, insert: `[${text}]()` },
      range: EditorSelection.cursor(range.from + text.length + 3),
    };
  });
  view.dispatch(tr, { userEvent: "input.format", scrollIntoView: true });
  return true;
}
