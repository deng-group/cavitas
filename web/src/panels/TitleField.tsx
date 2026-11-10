import { useEffect, useRef, useState } from "react";
import { useScene } from "../state/store";
import { sceneFrames, usePlayback } from "../state/playback";
import { useRuntime } from "../state/runtime";
import { inPane } from "../shell/protocol";
import { toShell, usePaneLabel } from "../shell/pane";
import { TITLE_TYPE } from "../lib/title-type";

/**
 * The scene's caption, over the scene, which is also the way to rename it.
 *
 * It sits on the canvas rather than in the panel because it is part of the
 * picture: it survives the panel being closed, and it is what an exported
 * figure carries. With the chrome on it is the last member of the row of
 * floating controls along the top edge — same height, same frosted material,
 * same curve at its ends — and it takes whatever width the controls on either
 * side leave; see `.scene-title`, which is where that arithmetic lives, because
 * what is standing in those corners is the panel's and the list's business and
 * not this heading's. A title that can be edited needs no pencil beside it —
 * clicking the words is the affordance every document interface already taught,
 * and one control does the work of two. The field is only mounted while it is
 * being typed in, so at rest this is a heading and not an input dressed as one.
 *
 * **A page of frames captions the frame.** The scene's name says which
 * structure this is and the frame's label says which of it you are looking at,
 * so the caption carries both and the second half changes as the playhead
 * moves — which is the only reading of "where am I" a played sequence offers
 * once the list is shut. It stops being editable there: the words on screen are
 * a frame's, they came from the call that built the sequence, and a rename
 * typed over something that changes again in 80 ms renames nothing.
 *
 * **A pane of a split page wears the same caption at its foot**, because the
 * row it would follow along the top is the page's. There the label also says
 * when the frame on screen is drawn between two of the pane's own, and a
 * double-click gives the pane the whole page.
 */
export function TitleField() {
  const runtime = useRuntime();
  const title = useScene((state) => state.title);
  const shown = useScene((state) => state.settings.showTitle);
  const chrome = useScene((state) => state.settings.showChrome);
  const setTitle = useScene((state) => state.setTitle);
  const index = usePlayback((state) => state.index);
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const frames = sceneFrames(runtime);
  const label = usePaneLabel(frames && frames.count > 1 ? (frames.labels[index] ?? "") : null);
  const caption = label === null ? title : [title, label].filter(Boolean).join(" · ");
  // A pane's caption stands on the pane's foot, always, across the whole row and over the triad where they meet;
  // what does not fit ends in "…" (user, 2026-11-09: "the title is too big and it dont convert to ... consequently
  // being weird. pls redesign", then "the text can overlap with the 3 axis (on top of 3 axis)").
  const pane = inPane(runtime);

  useEffect(() => {
    if (!editing) return;
    input.current?.focus();
    input.current?.select();
  }, [editing]);

  // Switched off on the Scene tab, for a page that names the structure above
  // the viewer and would otherwise say it twice.
  if (!shown) return null;

  // An untitled scene with the controls taken away has nothing to caption, and
  // a placeholder reading "Untitled scene" in a figure is worse than no
  // caption at all.
  if (!chrome && !caption) return null;

  // The box is the wrapper's, which knows where this heading begins and ends; a
  // width or a radius written here would have to guess at both twice.
  const shape = "h-full w-full rounded-[inherit] px-3 text-ink";
  const type = {
    fontSize: TITLE_TYPE.size,
    fontWeight: TITLE_TYPE.weight,
    letterSpacing: TITLE_TYPE.tracking,
  };

  return (
    <div
      className={`scene-title ${chrome ? "glass" : ""}`}
      aria-description={pane ? "Double-click to fill the page" : undefined}
      onDoubleClick={pane ? () => toShell({ kind: "maximize" }, runtime) : undefined}
    >
      {editing ? (
        <input
          ref={input}
          type="text"
          value={title}
          spellCheck={false}
          aria-label="Scene title"
          placeholder="Untitled scene"
          onChange={(event) => setTitle(event.target.value)}
          onBlur={() => setEditing(false)}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "Escape") {
              event.preventDefault();
              setEditing(false);
            }
          }}
          className={`${shape} bg-transparent outline-none`}
          style={type}
        />
      ) : label !== null ? (
        <div className={`${shape} flex items-center`} style={type}>
          <span className="truncate">{caption}</span>
        </div>
      ) : (
        <button
          type="button"
          aria-description="Rename this scene"
          onClick={() => setEditing(true)}
          className={`${shape} flex items-center text-left transition-colors duration-150 hover:bg-whisper`}
          style={type}
        >
          <span className="truncate">
            {title || <span className="text-ink-faint">Untitled scene</span>}
          </span>
        </button>
      )}
    </div>
  );
}
