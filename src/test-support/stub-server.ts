import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export type StubHandler = (req: IncomingMessage, res: ServerResponse, body: string) => void;

export interface StubServer {
  /** Base URL such as http://127.0.0.1:12345 (no trailing slash). */
  url: string;
  port: number;
  /** Highest number of requests in flight at the same time. */
  peakInFlight: () => number;
  /** Request bodies received, in arrival order. */
  requests: () => string[];
  close: () => Promise<void>;
}

/** Starts a local node:http server on an ephemeral loopback port. */
export async function startStub(handler: StubHandler): Promise<StubServer> {
  let inFlight = 0;
  let peak = 0;
  const received: string[] = [];
  const server = createServer((req, res) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    let released = false;
    res.on('close', () => {
      if (!released) {
        released = true;
        inFlight--;
      }
    });
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      received.push(body);
      handler(req, res, body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    peakInFlight: () => peak,
    requests: () => received,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
