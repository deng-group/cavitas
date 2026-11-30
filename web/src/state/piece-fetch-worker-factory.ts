import PieceFetchWorker from "./piece-fetch.worker?worker&inline";
export function makePieceFetchWorker(): Worker { return new PieceFetchWorker(); }
