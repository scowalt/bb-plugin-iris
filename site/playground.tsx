// The playground page: an editor for Iris markup and the real renderer beside it.
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { CATALOG, GROUPS } from "../core/catalog";
import { IrisBlock } from "../ui/block";
import { Glyph } from "../ui/views/kit";
import { Editor, type EditorApi } from "./editor";
import { ESTIMATE } from "./examples";
import { shareLink } from "./route";
import { rovingKeys } from "./roving";
import { toast } from "./sdk-shim";
import { copyText, store } from "./share";

const DRAFT = "iris-play-source";
/** How long typing pauses before the preview draws again. The editor itself never waits. */
const PREVIEW_DELAY = 150;
const VIEWS = ["edit", "preview"] as const;
const WIDTHS = ["chat", "phone"] as const;

/** Drops the link's code from the address, and tells the router, which replaceState doesn't. */
function leaveLink() {
  history.replaceState(null, "", "#/play");
  dispatchEvent(new HashChangeEvent("hashchange"));
}

function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

/** Draws only when its source or run changes, never on the editor's own renders. */
const Preview = memo(function Preview({ source, run }: { source: string; run: number }) {
  return <IrisBlock key={run} source={source} streaming={false} threadId={null} mode="gallery" stateKey={null} />;
});

export default function Playground({ shared, badLink }: { shared: string | null; badLink: boolean }) {
  // A shared link wins; otherwise the last edit in this tab comes back, so leaving the page loses nothing.
  const [source, setSource] = useState(() => shared ?? store.get("session", DRAFT) ?? ESTIMATE);
  // On a phone one pane shows at a time: a shared link opens on the card it shares, not its markup.
  const [view, setView] = useState<(typeof VIEWS)[number]>(() => (shared !== null ? "preview" : "edit"));
  const [width, setWidth] = useState<(typeof WIDTHS)[number]>("chat");
  const [run, setRun] = useState(0);
  const preview = useDebounced(source, PREVIEW_DELAY);
  const editor = useRef<EditorApi | null>(null);
  const examples = useMemo(() => GROUPS.map((g) => ({ group: g, names: CATALOG.filter((c) => c.group === g).map((c) => c.name) })).filter((g) => g.names.length), []);
  const opened = useRef(false);
  useEffect(() => {
    // The first render already starts from the link; a link opened later replaces the draft, undoably.
    const later = opened.current;
    opened.current = true;
    if (shared === null) return;
    if (later) editor.current ? editor.current.replaceAll(shared) : setSource(shared);
    setView("preview");
    // Once opened, the link's markup is the draft; Back won't bring the link's version over later edits,
    // and opening the same link again reads it again.
    leaveLink();
  }, [shared]);
  useEffect(() => {
    if (badLink) {
      toast("That link's markup couldn't be read, so the playground opened your last draft.");
      leaveLink();
    }
  }, [badLink]);
  useEffect(() => {
    const t = setTimeout(() => store.set("session", DRAFT, source), 300);
    return () => clearTimeout(t);
  }, [source]);
  const replace = (text: string) => (editor.current ? editor.current.replaceAll(text) : setSource(text));
  const share = () => {
    const link = shareLink(`${location.origin}${location.pathname}`, source);
    if (!link.ok) {
      toast(`This markup is too long for a link: ${link.length.toLocaleString("en-US")} characters, and a link carries ${link.max.toLocaleString("en-US")}. Copy the markup instead.`);
      return;
    }
    void copyText(link.url, "Link copied. It opens this markup in the playground.");
  };
  return (
    <div className="site-play" data-view={view}>
      <div className="site-play-switch" role="tablist" aria-label="View" onKeyDown={rovingKeys(VIEWS.indexOf(view), VIEWS.length, (k) => setView(VIEWS[k]))}>
        {VIEWS.map((v) => (
          <button key={v} id={`site-play-tab-${v}`} type="button" role="tab" aria-selected={view === v} aria-controls={`site-play-${v}`} tabIndex={view === v ? 0 : -1} onClick={() => setView(v)}>
            {v === "edit" ? "Markup" : "Preview"}
          </button>
        ))}
      </div>
      <section className="site-play-pane site-play-edit" id="site-play-edit" aria-label="Markup">
        <div className="site-toolbar">
          <label className="site-select">
            <Glyph name="layout-grid" size={14} />
            <select
              value=""
              onChange={(e) => {
                const c = CATALOG.find((x) => x.name === e.target.value);
                if (c) replace(c.example);
              }}
              aria-label="Load a component's example"
            >
              <option value="">Load an example</option>
              {examples.map((g) => (
                <optgroup key={g.group} label={g.group}>
                  {g.names.map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
            <Glyph name="chevron-down" size={14} />
          </label>
          <span className="site-toolbar-spacer" />
          <button type="button" className="site-icon-button" onClick={() => replace(ESTIMATE)} aria-label="Start over" title="Start over (Cmd+Z undoes it)">
            <Glyph name="rotate-ccw" size={15} />
          </button>
          <button type="button" className="site-icon-button" onClick={() => void copyText(source, "Markup copied")} aria-label="Copy the markup" title="Copy the markup">
            <Glyph name="copy" size={15} />
          </button>
          <button type="button" className="site-button site-button-sm site-share" onClick={share} aria-label="Copy a share link">
            <Glyph name="link" size={14} />
            <span>Share</span>
          </button>
        </div>
        <Editor value={source} onChange={setSource} label="Iris markup" api={editor} />
        <p className="site-play-hint" id="site-editor-hint">
          The preview renders as you type. Tab indents; press Esc, then Tab, to move on. Loading an example or starting over can be undone with Cmd+Z. <a href="#/components">Every prop is in the gallery.</a>
        </p>
      </section>
      <section className="site-play-pane site-play-preview" id="site-play-preview" aria-label="Preview">
        <div className="site-toolbar">
          <span className="site-toolbar-title">Preview</span>
          <span className="site-toolbar-spacer" />
          <div className="site-seg" role="radiogroup" aria-label="Preview width" onKeyDown={rovingKeys(WIDTHS.indexOf(width), WIDTHS.length, (k) => setWidth(WIDTHS[k]))}>
            {WIDTHS.map((w) => (
              <button key={w} type="button" role="radio" aria-checked={width === w} tabIndex={width === w ? 0 : -1} onClick={() => setWidth(w)} title={w === "chat" ? "Chat width" : "Phone width"}>
                <Glyph name={w === "chat" ? "monitor" : "smartphone"} size={14} />
                <span>{w === "chat" ? "Chat" : "Phone"}</span>
              </button>
            ))}
          </div>
          <button type="button" className="site-icon-button" onClick={() => setRun((n) => n + 1)} aria-label="Run again" title="Run again">
            <Glyph name="refresh-cw" size={15} />
          </button>
        </div>
        <div className="site-play-canvas">
          <div className="site-play-frame" data-width={width} data-iris-stage="">
            <Preview source={preview} run={run} />
          </div>
        </div>
      </section>
    </div>
  );
}
