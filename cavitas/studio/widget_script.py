"""The widget's front end, as the JavaScript module ``anywidget`` loads."""

from __future__ import annotations

from .frame_store_host import FRAME_STORE_HOST
from .frame_scripts import _GRIP, _RELAY
from .panel_messages import STATE_KEY


#: The widget's front end: the same iframe the inline viewer draws, plus the one
#: listener that relays what the page says into the kernel. Deliberately tiny —
#: everything the panel does is inside the page already, and a second copy of any
#: of it here would be a second thing to keep in step.
#:
#: The widget builds the frame itself, so it can hand over the remembered record
#: by writing it into the page ahead of the application rather than answering a
#: question about it later. The page then never asks.
_WIDGET_ESM = r"""
function render({ model, el }) {
  const key = "__CAVITAS_STATE_KEY__";
  const host = "cavitas:link-host";
__CAVITAS_RELAY__
__CAVITAS_GRIP__
__CAVITAS_FRAME_STORE__
  const frame = document.createElement("iframe");
  let outbound = 0;
  let saved = null;
  try { saved = window.localStorage.getItem(key); } catch {}
  const injected =
    `<script>window.__CAVITAS_STATE__=${JSON.stringify(saved).replaceAll("<", "\\u003c")};` +
    // The panel offers to save through Python only where a kernel is listening,
    // and inside the frame this flag is the only evidence of one.
    `window.__CAVITAS_PYTHON__="widget";window.__CAVITAS_PIECES__="comm";</script>`;
  frame.srcdoc = model.get("page").replace("<head>", `<head>${injected}`);
  frame.setAttribute(
    "sandbox",
    "allow-scripts allow-downloads allow-popups allow-popups-to-escape-sandbox allow-modals",
  );
  // Delegated so the frame may reach the loopback session behind a linked
  // window; a cross-origin frame, which the sandbox above makes this one, does
  // not inherit it. Hosts that do not know the feature ignore the name.
  frame.setAttribute("allow", "local-network-access");
  frame.setAttribute("title", "Cavitas viewer");
  frame.style.cssText = model.get("frame_style");
  // The height of a notebook cell's output is whatever produced it said, and
  // the structure that runs off the bottom of it is the reason this is here.
  const grip = window.__cavitasGrip(frame);
  // The way out of a host that will not open a window. The frame cannot follow
  // a link and neither can this document by itself, but a click on an anchor
  // here is a thing VS Code intercepts and hands to the real browser, port
  // forwarding included. It is clicked for the user, since the press inside the
  // frame was already the instruction to open one, and left on screen because a
  // host that ignores the click leaves them somewhere to press themselves.
  const link = document.createElement("a");
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.textContent = "Open the linked viewer in a browser window";
  link.style.cssText =
    "display:none;padding:6px 2px;font:12px/1.5 system-ui,sans-serif;color:inherit";
  // What the click above cannot do for itself when the kernel is on a remote
  // host. VS Code opens a link clicked in a notebook output through its opener
  // without `allowTunneling`, which is the only flag that makes it forward a
  // port, so the loopback address arrives at the browser unchanged and lands on
  // nothing. The forward has to be made by hand, and the line that makes it is
  // put here, under the link, rather than left for somebody to work out from a
  // blank tab. It appears only when Python says this session came over SSH.
  const advice = document.createElement("div");
  advice.style.cssText =
    "display:none;padding:0 2px 6px;font:12px/1.5 system-ui,sans-serif;color:inherit";
  const said = document.createElement("div");
  said.textContent = "Blank? Run this on your own machine, then reload that window:";
  const command = document.createElement("code");
  // Selected whole by one click, because it is a line to be copied rather than
  // read, and it is long enough to be worth not selecting by hand.
  command.style.cssText =
    "user-select:all;font:11px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace;word-break:break-all";
  advice.appendChild(said);
  advice.appendChild(command);

  const onMessage = (event) => {
    if (event.source !== frame.contentWindow) return;
    const data = event.data;
    if (data?.cavitas === "storage" && data.key === key) {
      try { window.localStorage.setItem(key, data.value); } catch {}
      // Every other viewer on the page, including the ones another widget
      // built: the panel is one set of settings shown in several frames.
      window.__cavitasRelay(key, data.value, frame.contentWindow);
      return;
    }
    if (data?.cavitas === "pieces" || data?.cavitas === "agent" || data?.cavitas === "compute" || data?.cavitas === "device") {
      // A streamed run's pieces (`cavitas/studio/comm_pieces.py`) the agent channel's messages and a feature's questions, as custom
      // comm messages: a trait set twice before the kernel reads it keeps only the second value.
      model.send(data);
      return;
    }
    if (data?.cavitas === "preview") {
      // The panel's photograph of itself, for the output the notebook saves.
      // Sent up the same socket as everything else and stored on a trait, so
      // the widget carries it in the bundle it offers the frontend. See
      // `cavitas/studio/preview.py`.
      model.set("preview", data.preview);
      model.save_changes();
      return;
    }
    if (data?.cavitas === "export") {
      // The kernel answers when it is next idle, which is what a panel button
      // pressed while a cell is running has to wait for either way.
      model.set("request", data.request);
      model.save_changes();
      return;
    }
    if (data?.cavitas === "browse") {
      // The save dialog the browser will not open, asking the kernel what is on
      // the machine it is running on. Same round trip as an export, and the same
      // wait on a busy kernel — a listing is not worth a channel of its own.
      model.set("browse_request", data.request);
      model.save_changes();
      return;
    }
    if (data?.cavitas === "search") {
      // "Find the cavities of what I am looking at." The one thing the panel
      // cannot answer for itself: the page holds coordinates, and a cavity
      // search is geometry in Python over the structure behind them.
      model.set("search_request", data.request);
      model.save_changes();
      return;
    }
    if (data?.cavitas === "item") {
      // One member of a handed-over set, asked for because the page carries the
      // list and not every structure in it. Its own pair of traits, because a
      // member asked for while a file is being written is a second question.
      model.set("item_request", data.request);
      model.save_changes();
      return;
    }
    if (data?.cavitas === host && data.kind === "relay") {
      // Everything the viewer wants to say to its linked window. The frame is
      // forbidden by the host's content policy from reaching the session's port
      // itself, so it goes over the kernel's socket instead. Its session travels
      // with it so Python can refuse a batch meant for a session that is gone.
      outbound += 1;
      model.set(
        "link_out",
        JSON.stringify({ n: outbound, session: data.session, messages: data.messages }),
      );
      model.save_changes();
      return;
    }
    if (data?.cavitas === host && data.kind === "request") {
      // Said before the kernel is involved at all, so the panel can tell a busy
      // kernel from a host with no relay in it — an older version of this
      // package, cached by an interpreter that has not been restarted.
      //
      // The press number goes back with it. Python stamps every reply with the
      // press it answers, so telling the frame which press this is gives it the
      // one thing it needs to ignore an answer to somebody else's: two presses
      // racing used to settle on whichever reply arrived first.
      const press = model.get("link_request") + 1;
      frame.contentWindow?.postMessage({ cavitas: host, kind: "accepted", request: press }, "*");
      model.set("link_state", JSON.stringify(data.state ?? null));
      model.set("link_request", press);
      model.save_changes();
      return;
    }
    if (!data || data.cavitas !== "state") return;
    model.set("state", data.state);
    model.save_changes();
  };
  window.addEventListener("message", onMessage);
  const onPull = () => frame.contentWindow?.postMessage({ cavitas: "pull" }, "*");
  model.on("change:pull", onPull);
  const onSettings = () => {
    let message = null;
    try { message = JSON.parse(model.get("settings_in") || "null"); } catch {}
    if (message?.patch) frame.contentWindow?.postMessage({ cavitas: "settings", ...message }, "*");
  };
  model.on("change:settings_in", onSettings);
  const onResult = () =>
    frame.contentWindow?.postMessage({ cavitas: "export-result", result: model.get("result") }, "*");
  model.on("change:result", onResult);
  const onBrowsed = () =>
    frame.contentWindow?.postMessage(
      { cavitas: "browse-result", result: model.get("browse_result") },
      "*",
    );
  model.on("change:browse_result", onBrowsed);
  const onMember = () =>
    frame.contentWindow?.postMessage(
      { cavitas: "item-result", result: model.get("item_result") },
      "*",
    );
  model.on("change:item_result", onMember);
  const onSearched = () =>
    frame.contentWindow?.postMessage(
      { cavitas: "search-result", result: model.get("search_result") },
      "*",
    );
  model.on("change:search_result", onSearched);
  const onReply = () => {
    let reply = null;
    try { reply = JSON.parse(model.get("link_reply") || "null"); } catch {}
    if (!reply) return;
    if (reply.kind === "opened" && reply.url) {
      link.href = reply.url;
      link.style.display = "block";
      // Not followed when the kernel got the editor to open it already: that
      // route forwards the port on the way, which this click cannot, and two
      // routes taken at once would be two windows.
      if (!reply.delivered) link.click();
      if (reply.tunnel) {
        command.textContent = reply.tunnel;
        advice.style.display = "block";
      }
    }
    frame.contentWindow?.postMessage({ cavitas: host, ...reply }, "*");
  };
  model.on("change:link_reply", onReply);
  const onInbound = () => {
    let payload = null;
    try { payload = JSON.parse(model.get("link_in") || "null"); } catch {}
    if (!payload?.messages?.length) return;
    frame.contentWindow?.postMessage(
      { cavitas: host, kind: "relay", session: payload.session, messages: payload.messages },
      "*",
    );
  };
  model.on("change:link_in", onInbound);
  let acked = 0;
  const onPieces = (content, buffers) => {
    if (content?.cavitas === "agent-result" || content?.cavitas === "compute-result" || content?.cavitas === "device-result") return frame.contentWindow?.postMessage(content, "*");
    if (content?.cavitas !== "pieces") return;
    if (content.batch) {
      // Acknowledged together, as the asks are gathered: the newest batch heard stands for every one before it.
      if (!acked) setTimeout(() => (model.send({ cavitas: "pieces", ack: acked }), (acked = 0)), 8);
      acked = Math.max(acked, content.batch);
    }
    const bytes = (buffers ?? []).map((view) => view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
    frame.contentWindow?.postMessage({ ...content, bytes }, "*", bytes);
  };
  model.on("msg:custom", onPieces);
  el.appendChild(frame);
  el.appendChild(grip);
  el.appendChild(link);
  el.appendChild(advice);
  return () => {
    window.removeEventListener("message", onMessage);
    model.off("change:pull", onPull);
    model.off("change:settings_in", onSettings);
    model.off("change:result", onResult);
    model.off("change:browse_result", onBrowsed);
    model.off("change:item_result", onMember);
    model.off("change:search_result", onSearched);
    model.off("change:link_reply", onReply);
    model.off("change:link_in", onInbound);
    model.off("msg:custom", onPieces);
  };
}
export default { render };
"""

#: The same front end with the one name both halves have to agree on filled in.
_WIDGET_JS = (
    _WIDGET_ESM.replace("__CAVITAS_RELAY__", _RELAY)
    .replace("__CAVITAS_GRIP__", _GRIP)
    .replace("__CAVITAS_FRAME_STORE__", FRAME_STORE_HOST)
    .replace("__CAVITAS_STATE_KEY__", STATE_KEY)
)
