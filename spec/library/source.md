# Library: source

## Demand

Read scene and trajectory resources through the supplied Source contract and two adapters.

## Behaviour

The public Resource is {kind: "scene-page" | "chunk" | "frame" | "whole-frame", id: string}. Source.read(key, signal) returns Promise<ArrayBuffer>; optional prefetch(keys, priority) hints future work; info() returns {randomAccess: boolean, latency: "memory" | "disk" | "lan" | "wan"}; optional onBytes(fn) returns an unsubscribe.

kernelSource(baseUrl) reads today's scene/, chunk/, frame/ and whole/ routes; staticSource(baseUrl) reads the same relative file paths. AbortSignal reaches fetch, non-success responses reject by name, gzip bytes are inflated if needed. Runtime, stores, three.js objects, worker protocols and compression layouts are private. A supplied workerFactory creates the composer; otherwise the library uses a module worker URL while the HTML keeps its inline worker.

*(user, 2026-10-23)*

## Never

Replace the single-file HTML build, leak per-viewer state between mounts, or infer a lone runtime from a split pane.

## Where it lives

web/src/library/, web/src/index.ts, web/src/react/index.ts, web/vite.lib.config.ts.

## Checks

Built Node import, adapters and disposal vitests; self-contained lib-mount.test.mjs; existing HTML and split suites.

## Status

Implemented and verified by both builds, Node import/adapters/disposal tests, the self-contained mount browser test and the unchanged HTML/split suites.
