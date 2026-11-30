import {
  BufferGeometry,
  CanvasTexture,
  DataTexture,
  FloatType,
  GLSL3,
  LinearFilter,
  Mesh,
  NearestFilter,
  Object3D,
  RGBAFormat,
  ShaderMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  Vector4,
  type Camera,
  type OrthographicCamera,
  type PerspectiveCamera,
} from "three";
import { ROW_WIDTH } from "./instances";
import { SAMPLE } from "./imposters";
import type { Vec3 } from "../../types";
import { readableInk } from "../../lib/color";
import type { Tag } from "../fog";

/**
 * The badges that name a cavity, drawn as one textured quad each.
 *
 * A label is text, and text in a WebGL scene is a picture of text: the words
 * are rasterised into a canvas once, the canvas becomes a texture, and the
 * texture is drawn on a quad that always faces the camera. That is what a
 * sprite is and it is why a badge costs nothing per frame — the rasterising
 * happens when the marker is built, not when it is drawn.
 *
 * **A badge is a constant number of pixels, not a constant number of
 * angstroms.** A sprite in three is sized in world units, so left alone it
 * would grow as the scene is zoomed into until one cavity's name filled the
 * canvas. `layout` solves the size in world units that puts the badge at its
 * own type size on screen, for the camera about to draw it, which is one
 * multiply per badge per frame and is what makes the label read the same at
 * every zoom.
 *
 * The badge is a rounded square in the cavity's own colour, and the ink is
 * whichever of white or near-black reads on that colour — which is what the
 * notebook renderer and the panel's own tag both do. White on every badge left
 * an amber or a lime cavity naming itself in text nobody could read.
 */

/** Where badges sit in the draw order: after the solids, before the markers. */
const BEFORE_MARKERS = 6;

/** The type size a badge is set in, in pixels of the canvas it is drawn on. */
const FONT_SIZE = 13;

/** Compact padding keeps the name legible without covering its cavity. */
const PADDING_X = 0.4;
const PADDING_Y = 0.3;

/** The texture is drawn at this multiple of its screen size, so it stays sharp. */
const OVERSAMPLE = 2;

export interface BadgeOptions {
  text: string;
  color: string;
  /** The badge's own strength, which the panel sets apart from the marker's. */
  opacity: number;
  /** Whether the badge is held in front of the whole scene. */
  inFront: boolean;
}

/** One badge rasterised, with the size it is drawn at in pixels. */
interface Painted {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

function badgeImage(options: BadgeOptions): Painted {
  const size = FONT_SIZE * OVERSAMPLE;
  const font = `bold ${size}px sans-serif`;
  const measure = window.document.createElement("canvas").getContext("2d");
  const words = options.text;
  const textWidth = measure ? ((measure.font = font), measure.measureText(words).width) : size * words.length;
  const width = Math.ceil(textWidth + 2 * PADDING_X * size);
  const height = Math.ceil(size + 2 * PADDING_Y * size);

  const canvas = window.document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const painter = canvas.getContext("2d");
  if (painter) {
    // The badge's own alpha is painted into the texture rather than set on the
    // material, so the ink stays solid on a faded badge: a label whose letters
    // faded with its background would be unreadable long before it was gone.
    painter.globalAlpha = Math.min(1, Math.max(0, options.opacity));
    painter.fillStyle = options.color;
    // A small rounded corner, which is the panel's own cavity tag: enough to
    // soften the plate, far short of the end caps a pill would put on it.
    round(painter, 0, 0, width, height, height * 0.22);
    painter.fill();
    painter.globalAlpha = 1;
    painter.font = font;
    painter.fillStyle = readableInk(options.color);
    painter.textAlign = "center";
    painter.textBaseline = "middle";
    painter.fillText(words, width / 2, height / 2 + size * 0.05);
  }
  return { canvas, width: width / OVERSAMPLE, height: height / OVERSAMPLE };
}

function round(
  painter: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  painter.beginPath();
  painter.moveTo(x + radius, y);
  painter.lineTo(x + width - radius, y);
  painter.quadraticCurveTo(x + width, y, x + width, y + radius);
  painter.lineTo(x + width, y + height - radius);
  painter.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
  painter.lineTo(x + radius, y + height);
  painter.quadraticCurveTo(x, y + height, x, y + height - radius);
  painter.lineTo(x, y + radius);
  // Back to where `moveTo` started, which is what closes the top-left corner.
  // Ending this curve at `(x, y + radius)` -- the point it starts from -- draws
  // nothing, and `closePath` then joins that point to the start with a straight
  // line: a diagonal slice across the corner of every badge in the scene.
  painter.quadraticCurveTo(x, y, x + radius, y);
  painter.closePath();
}

/** The badges standing in the scene, and the way to size them for a camera. */
export interface LabelLayer {
  readonly root: Object3D;
  readonly tags: Tag[];
  /**
   * Add one badge, and hand the depth cue the tag that owns it.
   *
   * `standOff` is how far towards the camera the badge is pushed off the point
   * it names: nothing for a badge held in front of the whole scene, and the
   * marker's own radius for one sitting in it, which the cue moves to the
   * camera-facing surface every frame.
   */
  add(options: BadgeOptions, center: Vec3, standOff: number, arrival?: (now: number) => number, area?: BadgeArea): void;
  dispose(): void;
}

/**
 * The footprint of the piece of a region a badge names: points (Cartesian Å, in the same frame as the badge's point)
 * each reaching `radius`. Pieces of one cavity whose footprints touch on screen are one area and show one badge.
 */
export interface BadgeArea {
  radius: number;
  points: Vec3[];
}

/** Each area's points as vectors, made once and read by every badge naming it: a region's badge has one copy in every drawn cell. */
const areaVectors = new WeakMap<BadgeArea, { radius: number; points: Vector3[] }>();
function vectorArea(area: BadgeArea): { radius: number; points: Vector3[] } {
  let made = areaVectors.get(area);
  if (!made) areaVectors.set(area, made = { radius: area.radius, points: area.points.map(([x, y, z]) => new Vector3(x, y, z)) });
  return made;
}

/** A badge's rows are three texels: where it stands and how solid, its size and texture corner, the far corner. */
const BADGE_TEXELS = 3;

/** Clear space around each badge in the atlas, so a neighbour never filters into its edge. */
const GUTTER = 2;

interface Badge {
  /** The handle's root, whose position the cavity is moved by. */
  owner: Object3D;
  image: Painted;
  at: Vector3;
  opacity: number;
  inFront: boolean;
  solid: boolean;
  /** Where its image sits in the atlas: u0, v0, u1, v1. */
  rect: [number, number, number, number];
  /** Its cavity's lineage, where the rows name sites. */
  site: number;
  /** How far towards the eye it stands off the point it names. */
  standOff: number;
  /** Where and how solid its row was last written, so an unmoved badge is not written again. */
  written: [number, number, number, number];
  /** The point it names, before the depth cue moves it. */
  center: Vector3;
  /** The footprint of the region piece it names, if it names one. */
  area?: { radius: number; points: Vector3[] };
  /** Whether another badge of its cavity names the same area on screen from nearer, so this one is not drawn. */
  merged: boolean;
}

interface Group {
  mesh: Mesh;
  material: ShaderMaterial;
  rows: DataTexture;
  badges: Badge[];
}

function badgeMaterial(inFront: boolean, solid: boolean): ShaderMaterial {
  const material = new ShaderMaterial({
    glslVersion: GLSL3,
    transparent: true,
    // Always tested, and a badge held in front writes a depth of its own: the
    // smallest the depth buffer holds, less the nearer it is, so it stands over
    // the whole scene and over every badge behind it with no sort. One sitting
    // in the scene is occluded by what is in front of it, as its marker is.
    depthTest: true,
    // A depth-writing badge stamps its quad wherever it is not discarded, so
    // only its drawn part writes; a badge asked to be see-through in the scene
    // is the one that cannot write, since its whole fill is part-transparent.
    depthWrite: inFront || solid,
    uniforms: {
      instanceRows: { value: null },
      atlas: { value: null },
      texel: { value: new Vector2(1, 1) },
      alphaTest: { value: solid ? 0.5 : inFront ? 0.02 : 0 },
      screen: { value: new Vector2(1, 1) },
      positionsBefore: { value: null },
      positionsFrom: { value: null },
      positionsTo: { value: null },
      positionsAfter: { value: null },
      phase: { value: 0 },
      curved: { value: 0 },
      weights: { value: new Vector4(0, 1, 0, 0) },
      positionsShape: { value: new Vector2(1, 1) },
      useSites: { value: 0 },
      easedPresence: { value: 1 },
      fogColor: { value: new Vector3(1, 1, 1) },
      fogLevel: { value: 0 },
      fogNear: { value: 0 },
      fogFar: { value: 1 },
    },
    vertexShader: /* glsl */ `
      ${SAMPLE}
      uniform highp sampler2D instanceRows;
      uniform vec2 screen;
      uniform float easedPresence;
      uniform float fogLevel;
      uniform float fogNear;
      uniform float fogFar;
      out vec2 vUv;
      out vec4 vRect;
      out float vAlpha;
      out float vDepth;
      const vec2 QUAD[6] = vec2[6](
        vec2(-0.5, -0.5), vec2(0.5, -0.5), vec2(0.5, 0.5),
        vec2(0.5, 0.5), vec2(-0.5, 0.5), vec2(-0.5, -0.5)
      );
      vec4 row(int texel) {
        int at = (gl_VertexID / 6) * ${BADGE_TEXELS} + texel;
        return texelFetch(instanceRows, ivec2(at % ${ROW_WIDTH}, at / ${ROW_WIDTH}), 0);
      }
      void main() {
        vec4 placed = row(0);
        vec4 sized = row(1);
        vec4 far = row(2);
        vec2 corner = QUAD[gl_VertexID % 6];
        // Where it names: its cavity's lineage on the frames, or a fixed point.
        vec4 site = siteAt(placed.x);
        vec3 centre = site.xyz + placed.yzw;
        float present = presenceOf(site);
        if (easedPresence > 0.5) present = present * present * (3.0 - 2.0 * present);
        // Stood off its marker towards the eye, along the eye's own ray, so it
        // is on the surface the camera sees and projects where its cavity does.
        vec3 eye = (inverse(modelViewMatrix) * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        vec3 away = eye - centre;
        centre += away * (far.z * 1.04 / max(length(away), 1e-4));
        vec4 view = modelViewMatrix * vec4(centre, 1.0);
        gl_Position = projectionMatrix * view;
        // A badge is its size on screen, in pixels, at any depth and zoom.
        gl_Position.xy += corner * sized.xy * 2.0 / screen * gl_Position.w;
        vRect = vec4(sized.zw, far.xy);
        vUv = mix(sized.zw, far.xy, corner + 0.5);
        // Faded by the haze between it and the camera, as the atoms are.
        float haze = 1.0;
        if (fogLevel > 0.0) {
          float t = clamp((-view.z - fogNear) / max(fogFar - fogNear, 1e-6), 0.0, 1.0) * fogLevel;
          haze = exp(-t * t);
        }
        vAlpha = far.w * present * haze;
        vDepth = clamp((-view.z - 1.0) / 799.0, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D atlas;
      uniform vec2 texel;
      uniform float alphaTest;
      in vec2 vUv;
      in vec4 vRect;
      in float vAlpha;
      in float vDepth;
      out vec4 fragment;
      void main() {
        vec2 uv = clamp(vUv, vRect.xy + 0.5 * texel, vRect.zw - 0.5 * texel);
        vec4 color = texture(atlas, uv);
        color.a *= vAlpha;
        if (color.a < alphaTest || color.a <= 0.0) discard;
        ${inFront ? "gl_FragDepth = 1e-4 * vDepth;" : ""}
        fragment = linearToOutputTexel(color);
      }
    `,
  });
  // For the WebGPU backend, which draws badges too (`viewer/gpu/backend.ts`).
  material.userData.imposter = "badge";
  material.userData.inFront = inFront;
  return material;
}

/**
 * Every cavity's badges, drawn from one texture in one draw per way of drawing
 * them, however many cavities there are.
 *
 * A badge was a sprite, and a sprite is a draw call: 512 cavities of a
 * supercell were some fourteen hundred of them a frame. Here each badge is
 * rasterised once into an atlas and is a row: what it names (its cavity's
 * lineage on the frames, or a fixed point), its size in pixels, its place in
 * the atlas, how far it stands off its marker and how solid it is. Where it
 * stands, how large it is on screen and how hazed are worked out on the card
 * from the camera and the frames' weights, so a row is written only when a
 * badge comes, goes, moves by hand or fades in, and a split's page, which
 * sets the camera and the weights of every pane it draws, moves every badge
 * of every pane in the frame it moves the scene. A texture rather than vertex
 * attributes, because on a served split page this mesh is drawn by the page's
 * copy of three, which copies attributes once and never again.
 */
export class BadgeBatch {
  readonly root = new Object3D();
  private badges: Badge[] = [];
  private groups: Group[] = [];
  private atlas: CanvasTexture | null = null;
  private changed = false;
  private readonly painted = new Map<string, Painted>();
  private readonly given = new Map<string, unknown>();
  private readonly screen = new Vector2(1, 1);
  /** The camera's turn the areas were last merged for. */
  private readonly mergedFor: number[] = [];

  /** Every badge material, so a scene-wide uniform (the frames' weights, the haze) reaches them. */
  get materials(): ShaderMaterial[] {
    return this.groups.map((group) => group.material);
  }

  /** Hand every badge material, now and rebuilt, one uniform. */
  uniform(name: string, value: unknown): void {
    this.given.set(name, value);
    for (const material of this.materials) {
      const slot = material.uniforms[name];
      if (slot) slot.value = value;
    }
  }

  /** One cavity's badges, moved with it by its root's position; `site` is its lineage where the rows name sites. */
  layer(site = 0): LabelLayer {
    const root = new Object3D();
    const tags: Tag[] = [];
    const own = new Set<Badge>();
    const batch = this;
    return {
      root,
      tags,
      add(options, center, standOff, arrival, area): void {
        const badge: Badge = {
          owner: root,
          image: batch.paint(options),
          at: new Vector3(center[0], center[1], center[2]),
          opacity: 1,
          inFront: options.inFront,
          solid: !options.inFront && options.opacity >= 1,
          rect: [0, 0, 1, 1],
          site,
          standOff,
          written: [NaN, NaN, NaN, NaN],
          center: new Vector3(center[0], center[1], center[2]),
          area: area && vectorArea(area),
          merged: false,
        };
        own.add(badge);
        batch.badges.push(badge);
        batch.changed = true;
        tags.push({
          center,
          radius: standOff,
          arrival,
          place(x, y, z) {
            badge.at.set(x, y, z);
          },
          fade(alpha) {
            badge.opacity = alpha;
          },
        });
      },
      dispose(): void {
        if (!own.size) return;
        batch.badges = batch.badges.filter((badge) => !own.has(badge));
        own.clear();
        tags.length = 0;
        batch.changed = true;
      },
    };
  }

  /** A badge's image, rasterised the first time its text, colour and strength are asked for. */
  private paint(options: BadgeOptions): Painted {
    const key = `${options.text}\u0000${options.color}\u0000${options.opacity}`;
    let image = this.painted.get(key);
    if (!image) {
      image = badgeImage(options);
      this.painted.set(key, image);
    }
    return image;
  }

  /**
   * Bring the rows up to date for the draw about to be made: the meshes
   * rebuilt if a badge came or went, a row written if its badge was moved or
   * faded, and the screen's size, which a size in pixels is read against.
   */
  layout(camera: Camera, height: number): void {
    const rebuilt = this.changed;
    if (this.changed) this.rebuild();
    this.mergeAreas(camera, rebuilt);
    const ortho = camera as OrthographicCamera;
    const perspective = camera as PerspectiveCamera;
    const aspect = ortho.isOrthographicCamera ? (ortho.right - ortho.left) / (ortho.top - ortho.bottom || 1) : perspective.aspect;
    if (height > 0 && (this.screen.y !== height || this.screen.x !== height * aspect)) {
      this.screen.set(height * aspect, height);
      this.uniform("screen", this.screen);
    }
    for (const group of this.groups) this.write(group, false);
  }

  /**
   * One badge for each area a cavity's region covers on screen. The pieces the cell box cuts a region into are
   * separate areas seen across the cut, and the same area seen along it: the faces' two pieces then lie one behind the
   * other. Pieces of one cavity whose footprints touch in the view are joined, and only the nearest piece's badge of
   * each joined area is drawn. Asked again only when the camera turns or a badge comes or goes.
   */
  private mergeAreas(camera: Camera, rebuilt: boolean): void {
    const turn = camera.matrixWorld.elements.slice(0, 11);
    if (!rebuilt && turn.every((value, at) => value === this.mergedFor[at])) return;
    this.mergedFor.splice(0, this.mergedFor.length, ...turn);
    const right = new Vector3().setFromMatrixColumn(camera.matrixWorld, 0).normalize();
    const up = new Vector3().setFromMatrixColumn(camera.matrixWorld, 1).normalize();
    const toward = new Vector3().setFromMatrixColumn(camera.matrixWorld, 2).normalize();
    const cavities = new Map<Object3D, Badge[]>();
    for (const badge of this.badges) {
      badge.merged = false;
      if (badge.area) cavities.set(badge.owner, [...(cavities.get(badge.owner) ?? []), badge]);
    }
    for (const pieces of cavities.values()) {
      if (pieces.length < 2) continue;
      const flat = pieces.map((badge) => badge.area!.points.map((point) => [point.dot(right), point.dot(up)]));
      const joined = pieces.map((_, at) => at);
      const root = (at: number): number => (joined[at] === at ? at : (joined[at] = root(joined[at])));
      for (let a = 0; a < pieces.length; a += 1) {
        for (let b = a + 1; b < pieces.length; b += 1) {
          if (root(a) === root(b)) continue;
          const reach = pieces[a].area!.radius + pieces[b].area!.radius;
          const touch = flat[a].some(([ax, ay]) => flat[b].some(([bx, by]) => (ax - bx) ** 2 + (ay - by) ** 2 < reach * reach));
          if (touch) joined[root(b)] = root(a);
        }
      }
      const nearest = new Map<number, Badge>();
      pieces.forEach((badge, at) => {
        const area = root(at);
        const held = nearest.get(area);
        if (!held || badge.center.dot(toward) > held.center.dot(toward)) nearest.set(area, badge);
      });
      const kept = new Set(nearest.values());
      for (const badge of pieces) badge.merged = !kept.has(badge);
    }
  }

  /** Write a group's rows, every one or only those whose badge has moved or faded since. */
  private write(group: Group, all: boolean): void {
    const texels = group.rows.image.data as Float32Array;
    let touched = false;
    group.badges.forEach((badge, at) => {
      const x = badge.at.x + badge.owner.position.x;
      const y = badge.at.y + badge.owner.position.y;
      const z = badge.at.z + badge.owner.position.z;
      const opacity = badge.merged ? 0 : badge.opacity;
      const [wx, wy, wz, wo] = badge.written;
      if (!all && x === wx && y === wy && z === wz && opacity === wo) return;
      badge.written = [x, y, z, opacity];
      const base = at * BADGE_TEXELS * 4;
      texels[base] = badge.site;
      texels[base + 1] = x;
      texels[base + 2] = y;
      texels[base + 3] = z;
      texels[base + 4] = badge.image.width;
      texels[base + 5] = badge.image.height;
      texels[base + 6] = badge.rect[0];
      texels[base + 7] = badge.rect[1];
      texels[base + 8] = badge.rect[2];
      texels[base + 9] = badge.rect[3];
      texels[base + 10] = badge.standOff;
      texels[base + 11] = opacity;
      touched = true;
    });
    if (touched) group.rows.needsUpdate = true;
  }

  /** Pack every badge's image into one atlas, and one mesh per way of drawing them. */
  private rebuild(): void {
    this.changed = false;
    this.clear();
    if (!this.badges.length) return;
    const images = [...new Set(this.badges.map((badge) => badge.image))];
    const width = Math.max(ROW_WIDTH, ...images.map((image) => image.canvas.width + 2 * GUTTER));
    const placed = new Map<Painted, [number, number]>();
    let x = 0;
    let y = 0;
    let shelf = 0;
    for (const image of images) {
      const { width: w, height: h } = image.canvas;
      if (x + w + 2 * GUTTER > width) {
        x = 0;
        y += shelf;
        shelf = 0;
      }
      placed.set(image, [x + GUTTER, y + GUTTER]);
      x += w + 2 * GUTTER;
      shelf = Math.max(shelf, h + 2 * GUTTER);
    }
    const canvas = window.document.createElement("canvas");
    canvas.width = width;
    canvas.height = Math.max(1, y + shelf);
    const painter = canvas.getContext("2d");
    for (const [image, [left, top]] of placed) painter?.drawImage(image.canvas, left, top);
    const atlas = new CanvasTexture(canvas);
    atlas.minFilter = LinearFilter;
    atlas.magFilter = LinearFilter;
    atlas.generateMipmaps = false;
    // The canvas holds sRGB bytes -- `#63387d` is `#63387d` -- and a texture
    // that does not say so is taken for linear, converted on the way out, and
    // lands on screen as `#a781ba`: every badge a pale wash of the colour it was
    // given. The shader samples it as sRGB and writes it back out as sRGB,
    // which is what three's own sprite material did.
    atlas.colorSpace = SRGBColorSpace;
    this.atlas = atlas;
    for (const badge of this.badges) {
      const [left, top] = placed.get(badge.image)!;
      const { width: w, height: h } = badge.image.canvas;
      // The canvas is flipped on upload, so its top row is the texture's last.
      badge.rect = [left / width, 1 - (top + h) / canvas.height, (left + w) / width, 1 - top / canvas.height];
    }
    const ways = new Map<string, Badge[]>();
    for (const badge of this.badges) {
      const way = `${badge.inFront} ${badge.solid}`;
      ways.set(way, [...(ways.get(way) ?? []), badge]);
    }
    for (const badges of ways.values()) {
      const { inFront, solid } = badges[0];
      const material = badgeMaterial(inFront, solid);
      const count = badges.length * BADGE_TEXELS;
      const rowsWide = Math.min(ROW_WIDTH, count);
      const rows = new DataTexture(
        new Float32Array(rowsWide * Math.ceil(count / rowsWide) * 4),
        rowsWide,
        Math.ceil(count / rowsWide),
        RGBAFormat,
        FloatType,
      );
      rows.magFilter = NearestFilter;
      rows.minFilter = NearestFilter;
      rows.generateMipmaps = false;
      material.uniforms.instanceRows.value = rows;
      for (const [name, value] of this.given) if (material.uniforms[name]) material.uniforms[name].value = value;
      material.uniforms.atlas.value = atlas;
      (material.uniforms.texel.value as Vector2).set(1 / width, 1 / canvas.height);
      const geometry = new BufferGeometry();
      geometry.setDrawRange(0, badges.length * 6);
      const mesh = new Mesh(geometry, material);
      mesh.frustumCulled = false;
      // Before every marker, so the one thing that can hide a badge is an
      // opaque atom in front of it. A marker's depth mask is an invisible
      // sphere; letting it cut a tag meant tags chopped in half by nothing
      // anybody could see. An opaque badge writes its own depth as it goes, so
      // the washes drawn after it do not run over the name either.
      mesh.renderOrder = inFront ? 1000 : BEFORE_MARKERS;
      this.root.add(mesh);
      this.groups.push({ mesh, material, rows, badges });
    }
    for (const group of this.groups) this.write(group, true);
  }

  private clear(): void {
    for (const group of this.groups) {
      group.mesh.geometry.dispose();
      group.material.dispose();
      group.rows.dispose();
    }
    this.groups = [];
    this.atlas?.dispose();
    this.atlas = null;
    this.root.clear();
  }

  dispose(): void {
    this.badges = [];
    this.painted.clear();
    this.clear();
  }
}
