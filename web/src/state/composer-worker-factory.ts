import ComposerWorker from "./stream-composer.worker?worker&inline";
export function makeComposerWorker(): Worker { return new ComposerWorker(); }
