/** The controls' surface and buttons, shared by every feature that draws one: the viewer's white, hairline, lift, ink and 36 px pills, without the frost a scaled host draws at the wrong size. */

import "../api";

cavitasEmbed.css(
  ".g,button{border:1px solid rgba(0,0,0,.09);background:rgba(255,255,255,.92);box-shadow:rgba(0,0,0,.02) 0 4px 6px,rgba(0,0,0,.05) 0 0 2px,rgba(0,0,0,.06) 0 16px 48px -12px;border-radius:9999px;font:13px/1.5 system-ui,sans-serif;letter-spacing:-.01em;color:#1d1d1f;font-variant-numeric:tabular-nums}" +
    "button{width:36px;height:36px;padding:0;display:grid;place-items:center;cursor:pointer}button:disabled{color:#c9c9cb;cursor:default}" +
    ".c{display:flex;padding:0;overflow:hidden}.c button{border:0;box-shadow:none;background:none;border-radius:0;width:38px}.c button+button{border-left:1px solid rgba(0,0,0,.09)}",
);
