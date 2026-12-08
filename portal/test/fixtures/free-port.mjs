/**
 * A free port picked by the operating system. The browser tests used to scan the same range (3201 to 3209) for a free port, and two
 * of them started at the same place, so when the runner started both files at once they probed the same port, both started a server
 * on it, one server failed to bind and exited, and the test file that lost talked to the other file's portal (a lab that was not
 * there) until that portal was stopped (connection refused). An operating system port is never handed out twice in a row, so two
 * files running at once cannot end up with the same one.
 */
import { createServer } from "node:net";

export function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}
