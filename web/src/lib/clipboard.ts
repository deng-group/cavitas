/**
 * Text on the clipboard, on the connections this viewer is actually opened over.
 *
 * `navigator.clipboard` exists only in a secure context, and a notebook served
 * from a remote machine over a plain http tunnel is not one — the very case the
 * snippets are for. The old textarea and `execCommand` route still works there,
 * so it is kept as the fallback rather than letting the copy throw.
 *
 * The result is returned rather than swallowed: a copy that quietly did nothing
 * is worse than one that says so, and every caller has somewhere to say it.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Refused or unavailable; the fallback below is the second attempt.
  }
  return legacyCopy(text);
}

function legacyCopy(text: string): boolean {
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  // Off-screen rather than hidden: a field that is not laid out cannot be selected.
  area.style.cssText = "position:fixed;top:0;left:-9999px;opacity:0";
  document.body.appendChild(area);
  try {
    area.select();
    return document.execCommand("copy");
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
