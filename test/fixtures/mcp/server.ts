import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

if (process.env.REQUIRED_TOKEN !== "s3cret") process.exit(3);
await new Server({ name: "fixture", version: "1.2.3" }, { capabilities: {} }).connect(new StdioServerTransport());
