// Types for vite.config.ts (which has no @types/node): the bridge's server hook, see vb-bridge.mjs.
type UpgradeServer = { on(event: 'upgrade', fn: (req: never, socket: never, head: never) => void): unknown };
export function attachBridge(server: UpgradeServer, options?: { allowOrigins?: string[]; log?: (message: string) => void; rpcbindPort?: number }): void;
export const HELLO: string;
