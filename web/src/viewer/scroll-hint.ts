/**
 * The brief overlay a plain scroll over an embedded scene shows: the scroll went
 * to the page, and this says which keys reach the scene.
 *
 * The wording, the show-then-fade timing (0.05 s in; 100 ms after the last
 * scroll, a second held and a second of fade, in `.scroll-hint` in
 * `styles.css`) are MapLibre GL JS's `CooperativeGesturesHandler`, under this
 * notice:
 *
 * Copyright (c) 2023, MapLibre contributors
 * All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without modification,
 * are permitted provided that the following conditions are met:
 *
 *     * Redistributions of source code must retain the above copyright notice,
 *       this list of conditions and the following disclaimer.
 *     * Redistributions in binary form must reproduce the above copyright notice,
 *       this list of conditions and the following disclaimer in the documentation
 *       and/or other materials provided with the distribution.
 *     * Neither the name of MapLibre GL JS nor the names of its contributors
 *       may be used to endorse or promote products derived from this software
 *       without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
 * "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
 * LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
 * A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT OWNER OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
 * LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING
 * NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
 * SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */
import { KEY } from "../lib/platform";
import type { CtrlScroll } from "../types";

const SHOWN_FOR = 100;

export function scrollHintText(ctrl: CtrlScroll): string {
  return `Use ${KEY.bypass} + scroll to ${ctrl}`;
}

/** Put the overlay in `host`; the returned call shows it once, and `dispose` takes it out. */
export function attachScrollHint(host: HTMLElement): { show(ctrl: CtrlScroll): void; dispose(): void } {
  const screen = document.createElement("div");
  screen.className = "scroll-hint";
  screen.setAttribute("aria-hidden", "true");
  const message = document.createElement("div");
  message.className = "scroll-hint-message glass";
  screen.appendChild(message);
  host.appendChild(screen);
  let timer = 0;
  return {
    show(ctrl) {
      message.textContent = scrollHintText(ctrl);
      screen.classList.add("scroll-hint-show");
      window.clearTimeout(timer);
      timer = window.setTimeout(() => screen.classList.remove("scroll-hint-show"), SHOWN_FOR);
    },
    dispose() {
      window.clearTimeout(timer);
      screen.remove();
    },
  };
}
