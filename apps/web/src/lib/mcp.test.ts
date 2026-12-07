// Covers the MCP client setting, including the case “names the endpoint and sends the token as a Bearer token”.
import { describe, expect, it } from "vitest";
import { mcpClientConfig } from "./mcp";

describe("the MCP client setting", () => {
  it("names the endpoint and sends the token as a Bearer token", () => {
    const parsed = JSON.parse(mcpClientConfig("https://admin.example.test/api/mcp", "iam_abc"));
    expect(parsed.mcpServers["academy-admin"]).toEqual({
      type: "http",
      url: "https://admin.example.test/api/mcp",
      headers: { Authorization: "Bearer iam_abc" },
    });
  });
});
