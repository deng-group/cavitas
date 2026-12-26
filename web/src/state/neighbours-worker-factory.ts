import NeighboursWorker from "./neighbours.worker?worker&inline";
export function makeNeighboursWorker(): Worker { return new NeighboursWorker(); }
