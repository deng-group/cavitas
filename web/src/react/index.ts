import { createElement, useEffect, useRef, type ReactElement, type CSSProperties } from "react";
import { defineCavitasStudio, defineCavitasWorkspace } from "../library/element";
import type { Options, SceneDocument } from "../library/types";
import type { WorkspaceHandle, WorkspaceHost, WorkspaceOptions } from "../workspace/types";

export interface CavitasStudioProps {
  scene: SceneDocument;
  options?: Options;
  className?: string;
  style?: CSSProperties;
}
/** Scene data crosses as properties; lifecycle belongs to the custom element. */
export function CavitasStudio({ scene, options, className, style }: CavitasStudioProps): ReactElement {
  const ref = useRef<HTMLElement & { scene?: SceneDocument; options?: Options }>(null);
  useEffect(() => { defineCavitasStudio(); }, []);
  useEffect(() => {
    if (ref.current) { ref.current.options = options; ref.current.scene = scene; }
  }, [scene, options]);
  return createElement("cavitas-studio", { ref, className, style });
}

/** The retired names of {@link CavitasStudio} and its props. */
export const CavitasViewer = CavitasStudio;
export type CavitasViewerProps = CavitasStudioProps;

export interface CavitasWorkspaceProps {
  host: WorkspaceHost;
  options?: WorkspaceOptions;
  /** Called once the Workspace is mounted, with its handle. */
  onHandle?(handle: WorkspaceHandle): void;
  className?: string;
  style?: CSSProperties;
}
/** The Workspace as `<cavitas-workspace>`: the host is taken once; later options reach it as `handle.set`. */
export function CavitasWorkspace({ host, options, onHandle, className, style }: CavitasWorkspaceProps): ReactElement {
  const ref = useRef<HTMLElement & { host?: WorkspaceHost; options?: WorkspaceOptions; readonly handle?: WorkspaceHandle }>(null);
  useEffect(() => { defineCavitasWorkspace(); }, []);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.options = options;
    if (element.host !== host) element.host = host;
    if (element.handle) onHandle?.(element.handle);
  }, [host, options, onHandle]);
  return createElement("cavitas-workspace", { ref, className, style });
}
