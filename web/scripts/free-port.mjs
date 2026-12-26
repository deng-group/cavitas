import { createServer } from "node:net";

/** A loopback port nothing listens on, so several suites run on one machine at once. */
export const freePort = () => new Promise((resolve, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
