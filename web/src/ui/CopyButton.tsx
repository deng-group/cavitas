import { useRuntime } from "../state/runtime";
import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { copyText } from "../lib/clipboard";
import { notify, notifyFailure } from "./Notice";
import { IconButton } from "./controls";

/**
 * Take these numbers to the clipboard, said with a glyph and no border.
 *
 * The panel already copies Python from two full-width buttons, which is the
 * right weight for the action a whole tab is about and far too much for one
 * beside a group of fields — a pill labelled "Python" under the camera would
 * read as a third thing the camera does. This is the same action at the weight
 * of a mark: an icon button, no border, a whisper of black under the pointer.
 *
 * The text is a function rather than a string because it is the live value at
 * the moment of the press, not the one this component last rendered with.
 *
 * It answers twice. The glyph becomes a check for as long as the notice is up,
 * which is the confirmation for the hand that is still on it, and the notice
 * itself says what landed on the clipboard for the eye that has already moved
 * back to the scene.
 */
export function CopyButton({
  text,
  title,
  done,
  size = 26,
  glyph = 13,
  tooltip,
}: {
  text(): string;
  /** What is being copied, for the pointer: "Copy the camera as Python". */
  title: string;
  /** What the notice says once it has landed: "Camera copied as Python". */
  done: string;
  size?: number;
  glyph?: number;
  /** Draw the title on this side, for a frame that never shows the browser's own. */
  tooltip?: "left" | "right" | "bottom";
}) {
  const runtime = useRuntime();
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (await copyText(text())) {
      notify(done, undefined, runtime);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } else {
      notifyFailure("This browser refused the clipboard", runtime);
    }
  };

  return (
    <span data-python="copy" className="contents">
      <IconButton title={title} onClick={copy} size={size} tooltip={tooltip}>
        {copied ? (
          <Check size={glyph} strokeWidth={2} aria-hidden />
        ) : (
          <Copy size={glyph} strokeWidth={2} aria-hidden />
        )}
      </IconButton>
    </span>
  );
}
