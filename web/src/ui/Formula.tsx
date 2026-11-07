import { Fragment } from "react";

/**
 * An empirical formula, set the way a journal sets one.
 *
 * `Al18C28H24O56` is eight things the eye has to sort into symbols and counts
 * before it can read the compound; Al₁₈C₂₈H₂₄O₅₆ is four, because a subscript
 * says "count" without spending a character on saying it. That is the whole of
 * this component: it is the only place in the viewer where a number is not set
 * in the monospace face, since a count in a formula belongs to the symbol in
 * front of it rather than to a column of its own.
 *
 * The digits stay digits in the markup, so the clipboard, a find-in-page and a
 * screen reader all get the flat string the session wrote — the subscript is a
 * fact about the type, not about the text.
 */
export function Formula({ text, className = "" }: { text: string; className?: string }) {
  return (
    <span className={`formula ${className}`}>
      {split(text).map((piece, index) => (
        <Fragment key={index}>{piece.count ? <sub>{piece.text}</sub> : piece.text}</Fragment>
      ))}
    </span>
  );
}

/**
 * The string as runs of digits and everything else.
 *
 * A run of digits is a count only when a symbol precedes it, so a formula that
 * arrives with a leading coefficient or a suffix this parser has never seen is
 * still printed whole and in order. A viewer that dropped what it could not
 * classify would be reporting a different compound.
 */
function split(text: string): { text: string; count: boolean }[] {
  return (text.match(/\d+|\D+/g) ?? []).map((run, index, runs) => ({
    text: run,
    count: /^\d/.test(run) && /[A-Za-z)\]]$/.test(runs[index - 1] ?? ""),
  }));
}
