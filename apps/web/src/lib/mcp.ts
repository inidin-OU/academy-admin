/** An MCP client's setting for the console's endpoint (the "mcpServers" form most clients read). */
export function mcpClientConfig(endpoint: string, token: string): string {
  return JSON.stringify(
    { mcpServers: { "academy-admin": { type: "http", url: endpoint, headers: { Authorization: `Bearer ${token}` } } } },
    null,
    2,
  );
}
