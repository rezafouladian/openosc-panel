// A simulated VirtualBench on a free port behind a local bridge, as the page's WebSocket reaches it: what the checks of
// the VirtualBench's parts (check-vb-dig.mts, check-vb-phos.mts) connect to.
import { localBridge, pageSocket } from './fake-net.mts';
import { FakeVb, serveFakeVb } from './vb-fake.mts';

export async function linkFakeVb() {
  const fake = new FakeVb(), device = await serveFakeVb(fake, 0);
  const { http, bridge } = await localBridge(undefined, { '/vb': device.port });
  globalThis.WebSocket = pageSocket(bridge);
  return {
    fake, target: { via: 'net', host: '127.0.0.1', bridge } as const,
    calls: (m: string) => fake.calls.filter((c) => c.method === m),
    close: async () => { await device.close(); http.close(); },
  };
}
