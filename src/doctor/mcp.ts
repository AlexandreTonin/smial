import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import pkg from "../../package.json";
import { expandSecrets } from "../secrets";
import type { McpServer } from "../smialfile/schema";
import type { Check, Context } from "./types";

export const MCP_TIMEOUT = 10;

const expandAll = (values: Record<string, string> | undefined, secrets: Record<string, string>) =>
  Object.fromEntries(Object.entries(values ?? {}).map(([key, value]) => [key, expandSecrets(value, secrets)]));

function transportFor(server: McpServer, { env, environment, secrets }: Context) {
  if (server.url) return new StreamableHTTPClientTransport(new URL(server.url), { requestInit: { headers: expandAll(server.headers, secrets) } });
  return new StdioClientTransport({
    command: server.command!,
    args: server.args,
    cwd: server.cwd ?? env.project,
    env: { ...(environment as Record<string, string>), ...secrets, ...expandAll(server.env, secrets) },
    stderr: "ignore",
  });
}

export async function checkMcp(name: string, server: McpServer, context: Context, seconds = MCP_TIMEOUT): Promise<Check> {
  const client = new Client({ name: "smial-doctor", version: pkg.version });
  const transport = transportFor(server, context);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`no response to initialize after ${seconds}s`)), seconds * 1000)));
  try {
    await Promise.race([client.connect(transport), timeout]);
    const info = client.getServerVersion();
    return { group: "mcp", name, status: "ok", detail: info ? `${info.name} ${info.version}` : "handshake completed" };
  } catch (error) {
    return { group: "mcp", name, status: "fail", detail: error instanceof Error ? error.message.split("\n")[0]! : String(error) };
  } finally {
    clearTimeout(timer);
    await transport.close().catch(() => {});
  }
}
