import { useRuntime } from "../../state/runtime";
import { useState } from "react";
import { Box, Check, Copy, FileDown, FolderOpen, Image, Terminal } from "lucide-react";
import { useScene } from "../../state/store";
import { initialPoses, positionsFor } from "../../state/pose-records";
import { frameCoordinates, usePlayback } from "../../state/playback";
import { DEFAULT_SETTINGS } from "../../state/defaults";
import { structureToCif } from "../../lib/cif";
import { canChooseLocation, save, type SaveResult } from "../../lib/download";
import { settingsSnippet } from "../../lib/snippet";
import { copyText } from "../../lib/clipboard";
import { notifyFailure } from "../../ui/Notice";
import {
  encodeBlob,
  pythonChannel,
  saveThroughPython,
  type ExportKind,
} from "../../lib/pythonExport";
import type { SavePlace } from "../../lib/savePlace";
import type { Pose } from "../../types";
import { useViewerHandle } from "../../viewer/handle";
import { dataUriToBlob } from "../../viewer/screenshot";
import { Button, Note, Row, Section, Segmented, SliderRow, TextField, Toggle } from "../../ui/controls";
import { Fold } from "../../ui/Fold";
import { SavePanel } from "../SavePanel";

const SCALES = [
  { value: "1", label: "1x" },
  { value: "2", label: "2x" },
  { value: "4", label: "4x" },
];

const CIF = {
  description: "Crystallographic Information File",
  extension: "cif",
  mimeType: "chemical/x-cif",
};
const PNG = { description: "PNG image", extension: "png", mimeType: "image/png" };

/** The models Python writes: spheres as spheres, in the colours on screen. */
const MODEL_FORMATS = [
  { value: "glb", label: "GLB" },
  { value: "gltf", label: "glTF" },
  { value: "obj", label: "OBJ" },
];

/** Four of the formats ASE writes; the rest are reachable from Python itself. */
const STRUCTURE_FORMATS = [
  { value: "cif", label: "CIF" },
  { value: "xyz", label: "XYZ" },
  { value: "pdb", label: "PDB" },
  { value: "vasp", label: "POSCAR" },
];

/**
 * The three things that leave the panel, and the one name they all take.
 *
 * The file name is a field rather than a section because it belongs to every
 * one of them; the three ways out are folded under it, and the picture is the
 * one that starts open because it is the one asked for most.
 *
 * Where there is a session behind this page, every one of them can go through
 * the save dialog in `panels/SavePanel.tsx` — the folder is chosen on the
 * machine running Python, which over a tunnel is the machine the file is for.
 * Where there is not, the browser saves as it always did, through its own dialog
 * if it has one and into its download folder if it has not.
 */
function labelFor(formats: { value: string; label: string }[], value: string): string {
  return formats.find((format) => format.value === value)?.label ?? value.toUpperCase();
}

/** One save waiting on a folder: what to write, in what format, called what. */
interface Asking {
  kind: ExportKind;
  format: string;
  title: string;
  /** Built here rather than at the far end — a capture, a CIF — once a folder is known. */
  contents?(): Promise<Blob | string>;
}

export function ExportTab() {
  const runtime = useRuntime();
  const state = useScene();
  const handle = useViewerHandle();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<SaveResult | null>(null);
  const chooses = canChooseLocation();
  const channel = pythonChannel();
  const [modelFormat, setModelFormat] = useState("glb");
  const [structureFormat, setStructureFormat] = useState("cif");
  const [asking, setAsking] = useState<Asking | null>(null);
  const [written, setWritten] = useState<string | null>(null);
  const { imageScale, imageTransparent, imageCrop, imageMargin, centerBox } = state.settings;

  /**
   * Hand one file to the session that opened this panel, in the folder chosen.
   *
   * What comes back is a path on that machine, which is the thing worth
   * showing: it is where the file actually is, and over a tunnel that is not
   * the machine this browser is running on.
   */
  const saveInPython = async (asking: Asking, place: SavePlace): Promise<string | null> => {
    let built: Blob | string | undefined;
    try {
      built = await asking.contents?.();
    } catch (error) {
      return (error as Error).message;
    }
    const data =
      built === undefined
        ? undefined
        : await encodeBlob(typeof built === "string" ? new Blob([built]) : built);
    const { path, error } = await saveThroughPython(asking.kind, asking.format, place, data, runtime);
    if (error) return error;
    setSaved(null);
    setWritten(path ?? null);
    return null;
  };

  /** The capture, taken at the moment it is wanted rather than before. */
  const capture = async (): Promise<Blob> => {
    if (!handle) throw new Error("the scene is not drawn yet");
    const uri = await handle.screenshot({
      scale: imageScale,
      transparent: imageTransparent,
      crop: imageCrop,
      background: state.settings.background,
    });
    return dataUriToBlob(uri);
  };

  const savePng = async () => {
    if (!handle) return;
    if (channel) {
      setAsking({ kind: "file", format: "png", title: "Save PNG", contents: capture });
      return;
    }
    setBusy(true);
    setWritten(null);
    try {
      setSaved(await save(state.fileName, await capture(), PNG));
    } catch (error) {
      notifyFailure((error as Error).message, runtime);
    } finally {
      setBusy(false);
    }
  };

  // The frame on screen, in a scene that carries frames: a band's images are
  // thirty-one different structures, and the one somebody is looking at is the
  // one they mean to save. `frameCoordinates` already carries whatever the
  // panel has done to its guests, because a pose is written into the sequence
  // itself. See `state/playback.ts`.
  const cif = async () =>
    structureToCif(
      state.document,
      state.document.frames
        ? frameCoordinates(usePlayback.of(runtime).getState().index, undefined, runtime)
        : positionsFor(state.document, state.poses),
    );

  const saveCif = async () => {
    if (channel) {
      setAsking({ kind: "file", format: "cif", title: "Save CIF", contents: cif });
      return;
    }
    setWritten(null);
    setSaved(await save(state.fileName, await cif(), CIF));
  };

  const copySnippet = async () => {
    // The labels these are keyed by are the grouping's, so a view taken at a
    // tolerance other than the search's own has to say which one, or the call
    // it writes would put them on different cavities.
    const grouping = state.document.grouping;
    const moved = grouping && state.rung !== grouping.index;
    const opened = initialPoses(state.document);
    const poses: Record<string, Pose> = {};
    if (!state.document.frames) {
      for (const [label, pose] of Object.entries(state.poses)) {
        if (JSON.stringify(pose) !== JSON.stringify(opened[label])) poses[label] = pose;
      }
    }
    const written = await copyText(
      settingsSnippet(state.settings, DEFAULT_SETTINGS, {
        camera: handle?.camera(),
        cavityOverrides: state.cavityOverrides,
        tolerance: moved ? grouping.rungs[state.rung]?.symprec : undefined,
        parts: state.document.parts,
        featureSettings: state.document.featureSettings,
        poses,
      }),
    );
    if (!written) {
      notifyFailure("This browser refused the clipboard", runtime);
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div data-python="save" className="contents">
      <Section>
        <TextField
          value={state.fileName}
          onChange={state.setFileName}
          ariaLabel="File name"
          placeholder="cavitas-structure"
        />
        {/* Where a file lands is the one thing a silent download never says, and
            over SSH it is the only thing worth saying: the browser is on one
            machine and the terminal is on another. */}
        <p className="flex items-start gap-1.5 pt-2 text-[11px] leading-snug text-ink-faint">
          <FolderOpen size={12} strokeWidth={1.75} aria-hidden className="mt-[3px] shrink-0" />
          {channel
            ? "Saving opens a dialog that browses the machine running Python, so the file lands where the work is rather than beside this browser."
            : chooses
              ? "Saving opens your system dialog, so you choose the folder and can rename it there."
              : "This browser cannot open a save dialog, so files land in its download folder — on whichever machine is running the browser, not on the server."}
        </p>
      </Section>

      <Fold id="export.image" title="Image" value={`${imageScale}x`}>
        <Row settingKey="imageScale" label="Resolution" hint="Enlarges the canvas for the capture alone">
          <Segmented
            value={String(imageScale)}
            options={SCALES}
            onChange={(value) => state.patch({ imageScale: Number(value) })}
            ariaLabel="Screenshot resolution"
          />
        </Row>
        <Row settingKey="imageTransparent" label="Transparent background">
          <Toggle
            checked={imageTransparent}
            onChange={(imageTransparent) => state.patch({ imageTransparent })}
            ariaLabel="Capture with a transparent background"
          />
        </Row>
        {/* A canvas is the shape of the window and a structure is not, so a
            capture carries a band of nothing down whichever side the framing
            left over. */}
        <Row settingKey="imageCrop" label="Crop to content" hint="Trim the empty margin around what the scene drew">
          <Toggle
            checked={imageCrop}
            onChange={(imageCrop) => state.patch({ imageCrop })}
            ariaLabel="Trim the empty background from the capture"
          />
        </Row>
        {imageCrop && (
          <Row settingKey="centerBox" label="Centre the cell" hint="Equal blank space left and right of the lattice box">
            <Toggle
              checked={centerBox}
              onChange={(centerBox) => state.patch({ centerBox })}
              ariaLabel="Centre the lattice box in the cropped picture"
            />
          </Row>
        )}
        {imageCrop && (
          <SliderRow settingKey="imageMargin"
            label="Margin · px"
            hint="Air kept around what the scene drew"
            value={imageMargin}
            onChange={(imageMargin) => state.patch({ imageMargin: Math.round(imageMargin) })}
            min={0}
            max={80}
            step={1}
            decimals={0}
          />
        )}
        <Button variant="solid" onClick={savePng} disabled={!handle || busy} className="mt-1 w-full">
          <Image size={13} strokeWidth={2} aria-hidden />
          {busy ? "Capturing" : channel ? "Save PNG…" : "Save PNG"}
        </Button>
        <Note>
          The live camera is captured, so the framing set with the mouse is kept, and the scene
          title is drawn into the image.
          {imageCrop &&
            (imageTransparent
              ? " Cropping keeps every pixel the scene drew, discards the clear ones around them, and sets the title in a band above what is left."
              : ` Cropping discards the margin still left in ${state.settings.background}, so anything drawn in that colour is treated as background too, and sets the title in a band above what is left.`)}
        </Note>
      </Fold>

      <Fold id="export.structure" title="Structure" value={channel ? structureFormat.toUpperCase() : "CIF"}>
        <Button variant="outline" onClick={saveCif} className="w-full">
          <FileDown size={13} strokeWidth={2} aria-hidden />
          {channel ? "Save CIF…" : "Download CIF"}
        </Button>
        {channel && (
          <>
            <Row label="Format" hint="Written by ASE, in the session that opened this panel">
              <Segmented
                value={structureFormat}
                options={STRUCTURE_FORMATS}
                onChange={setStructureFormat}
                ariaLabel="Structure format Python writes"
              />
            </Row>
            <Button
              variant="solid"
              onClick={() =>
                setAsking({
                  kind: "structure",
                  format: structureFormat,
                  title: `Save ${labelFor(STRUCTURE_FORMATS, structureFormat)} in Python`,
                })
              }
              className="w-full"
            >
              <Terminal size={13} strokeWidth={2} aria-hidden />
              Save {labelFor(STRUCTURE_FORMATS, structureFormat)} in Python…
            </Button>
          </>
        )}
        <Note>
          One P1 cell, with every guest at the pose the panel currently has it. The repeats on
          screen are the same atoms drawn again, not a larger structure.{" "}
          {channel
            ? "The CIF is written by this page and the rest by ASE; both land in the folder the save dialog was left on, beside the interpreter. To carry the structure on rather than file it, call viewer.to_pymatgen() or viewer.to_ase()."
            : "To continue in Python instead, call viewer.to_pymatgen() or viewer.to_ase() — a download lands beside the browser, which over a tunnel is not where the interpreter is."}
        </Note>
      </Fold>

      <Fold id="export.model" title="Model" value={channel ? modelFormat.toUpperCase() : "Python"}>
        {channel ? (
          <>
            <Row label="Format" hint="GLB carries meshes, colours and opacity in one file">
              <Segmented
                value={modelFormat}
                options={MODEL_FORMATS}
                onChange={setModelFormat}
                ariaLabel="Model format Python writes"
              />
            </Row>
            <Button
              variant="solid"
              onClick={() =>
                setAsking({
                  kind: "model",
                  format: modelFormat,
                  title: `Save ${labelFor(MODEL_FORMATS, modelFormat)} in Python`,
                })
              }
              className="w-full"
            >
              <Box size={13} strokeWidth={2} aria-hidden />
              Save {labelFor(MODEL_FORMATS, modelFormat)} in Python…
            </Button>
          </>
        ) : null}
        <Note>
          The scene as a solid: every atom a sphere, every bond a cylinder, in the colours and at
          the opacities on screen. It is written by the session that opened this panel, because
          that is where the exporter lives — and where the file is wanted.{" "}
          {channel === "widget"
            ? "The kernel writes it as soon as it is free, so a request made while a cell is running lands when that cell finishes."
            : channel
              ? "The path it reports is on the machine serving this page."
              : "This page has no session behind it, so nothing here can write one; call viewer.save(\"scene.glb\") from Python."}
        </Note>
      </Fold>

      <Fold id="export.reproduce" title="Reproduce" value="Python">
<div data-python="copy">        <Button variant="outline" onClick={copySnippet} className="w-full">
          {copied ? (
            <Check size={13} strokeWidth={2} aria-hidden />
          ) : (
            <Copy size={13} strokeWidth={2} aria-hidden />
          )}
          {copied ? "Copied" : "Copy this view as Python"}
        </Button></div>
        <Note>
          The <code className="font-mono">cavitas.View</code> call that rebuilds what is on screen,
          carrying only the settings that were changed.
        </Note>
      </Fold>

      {written && (
        <div className="animate-tab-in flex items-start gap-2 rounded-lg bg-whisper px-3 py-2">
          <Check size={13} strokeWidth={2.5} aria-hidden className="mt-[3px] shrink-0 text-ink" />
          <p className="min-w-0 text-[11px] leading-snug text-ink-muted">
            Written by Python to <span className="font-mono break-all text-ink">{written}</span>
          </p>
        </div>
      )}

      {saved && (
        <div className="animate-tab-in flex items-start gap-2 rounded-lg bg-whisper px-3 py-2">
          <Check size={13} strokeWidth={2.5} aria-hidden className="mt-[3px] shrink-0 text-ink" />
          <p className="min-w-0 text-[11px] leading-snug text-ink-muted">
            Saved <span className="font-mono break-all text-ink">{saved.name}</span>
            {saved.chosen ? " where you chose it." : " to this browser's download folder."}
          </p>
        </div>
      )}

      {asking && (
        <SavePanel
          title={asking.title}
          extension={asking.format}
          fileName={state.fileName}
          onSave={(place) => saveInPython(asking, place)}
          onClose={() => setAsking(null)}
        />
      )}
    </div>
  );
}
