/**
 * The panel's own controls, and the React they are made with: what a feature draws a page of its own from (`api.ui`).
 *
 * A row, a slider, a fold here is the one the built-in pages show, so a feature's page looks and answers as they do. The
 * components read the viewer they stand in, so they are drawn only in a page given to `api.panel`.
 */
import * as React from "react";
import { createPortal } from "react-dom";
import { useStore } from "zustand";
import { SettingHeader } from "../panels/settings/SettingHeader";
import { PoseEditor } from "../panels/PoseEditor";
import { foldIsOpen, useScene as useStoreState } from "../state/store";
import { Appearance } from "../ui/Appearance";
import * as controls from "../ui/controls";
import { Fold } from "../ui/Fold";
import { NumberField } from "../ui/NumberField";
import { PageRow } from "../ui/PageRow";
import { SectionLink } from "../ui/SectionLink";
import { Tag } from "../ui/Tag";
import type { SceneState } from "./scene";
import type { Ui } from "./types";

/** One value of the scene's state; the component is drawn again when it changes. */
export const useScene: <T>(read: (state: SceneState) => T) => T = useStoreState;

export { foldIsOpen };

/** Everything `api.ui` offers. */
export const ui = {
  React, createPortal, useStore, useScene, foldIsOpen,
  ...controls, Appearance, Fold, NumberField, PageRow, SectionLink, SettingHeader, Tag,
  /** The six numbers and the gizmo that turn and move one molecule, by the name it is filed under. */
  MoleculePose: PoseEditor,
} satisfies Ui;
