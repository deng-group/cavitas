# Third-party notices for the panelled viewer

`cavitas-ui.html` is a single built file with its whole runtime inlined: it
fetches nothing, which is the point of it — a notebook cell has no server to
fetch from, a saved notebook is only as durable as the URLs in it, and a laptop
on a plane draws nothing if a script tag has to be resolved first.

Inlining a library means shipping it, so the notices travel with it. These are
the components whose licences require attribution. The full source of each is
its own published package; what is inlined here is the built, tree-shaken part
the viewer actually draws with.

## three.js

The renderer. `web/src/viewer/gl/` builds the scene, the camera and the sphere
and cylinder imposters on it; see `design-rendering.md` for what that means and
why the move onto it was made.

> The MIT License
>
> Copyright © 2010-2026 three.js authors
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.

## React and React DOM

The panel. Both carry the MIT licence in the same terms, under
`Copyright (c) Meta Platforms, Inc. and affiliates`, and the built file keeps
their own `@license` banners inline.

## Zustand, Lucide

The store (Zustand, MIT) and the icon set (lucide-react, ISC). Their banners are preserved inline.

## Zod

The settings schema, MIT.

## react-material-expressive

The loading ring in the corner while playing waits for frames
(`web/src/panels/Buffering.tsx`) is adapted from its wavy `Circle`
(`src/components/progress-bar/Circle.tsx` and `_shapes.ts`,
<https://github.com/gersilva96/react-material-expressive>): the rippled ring
sampled into a Catmull-Rom path, revealed by dash lengths in its own length
space, its phase morphed so the wave travels.

> MIT License
>
> Copyright (c) 2026 Germán Silva
>
> Permission is hereby granted, free of charge, to any person obtaining a copy
> of this software and associated documentation files (the "Software"), to deal
> in the Software without restriction, including without limitation the rights
> to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
> copies of the Software, and to permit persons to whom the Software is
> furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all
> copies or substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
> IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
> FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
> AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
> LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
> SOFTWARE.
