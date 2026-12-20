import type { Server } from "node:http";

export function createMockRelayServer(opts?: { log?: (line: string) => void }): Server;
