[简体中文](MCP.md) | English

# MCP

Lantu provides a **read-only MCP interface** so MCP-capable agents such as Claude Desktop, Claude Code, Cursor, Codex, and Copilot can read projects, designs, delivery checks, comments, and components.

Lantu itself does not call a model or need a model API key; the model and subscription come from the user's own agent.

## Local stdio

1. Create a project API token in Lantu under **Project settings → Developer**.
2. Set environment variables, or run `node cli/lantu.js login --base ... --token ...` first:

```bash
export LANTU_BASE=https://design.example.com
export LANTU_TOKEN=ytk_xxx
export LANTU_PROJECT=<optional project id>
```

3. Start it:

```bash
node mcp/server.js
# or
npm run mcp
```

Configure it in an MCP client that supports stdio, for example:

```json
{
  "mcpServers": {
    "lantu": {
      "command": "node",
      "args": ["/path/to/lantu/mcp/server.js"],
      "env": {
        "LANTU_BASE": "https://design.example.com",
        "LANTU_TOKEN": "ytk_xxx"
      }
    }
  }
}
```

Configuration file locations differ by client; follow the MCP instructions for your client.

## Remote `/mcp`

The server exposes `POST /mcp` (Streamable HTTP) inside the existing Fastify app:

```text
https://your-domain/mcp
Authorization: Bearer ytk_xxx
```

- Reuses project API tokens, project scoping, permissions, and audit;
- No extra container or separate MCP service;
- Supports OAuth 2.1 (dynamic client registration + PKCE) as well as Bearer auth with project API tokens;
- OAuth clients open the Lantu login/consent page, choose a project, and receive a read-only project API token; that token appears in the project's API token list and can be revoked at any time;
- Metadata endpoints: `/.well-known/oauth-protected-resource` and `/.well-known/oauth-authorization-server`;
- `GET /mcp` returns 405, `DELETE /mcp` returns 204.

In a Claude / ChatGPT custom connector, enter `https://your-domain/mcp` and follow the login and consent prompts; clients without OAuth support can use `Authorization: Bearer ytk_...` directly.

Each self-hosted instance serves its own `/mcp`; design data does not need to go through an official hosted Lantu MCP service.

## Tools

Only read-only tools are exposed for now:

| Tool | Purpose |
| --- | --- |
| `list_projects` | List projects visible to the token |
| `get_project` | Basic project information |
| `list_designs` | Design list |
| `get_design_summary` | Design summary: boards, delivery checklist, comment and component counts |
| `get_design` | Full design JSON (may be large) |
| `get_delivery` | Full delivery data (may be large) |
| `list_comments` | Project comments, optionally limited |
| `get_components` | Confirmed component list |
| `list_files` | Original file list |

Prefer `get_design_summary` first, then call `get_design` or `get_delivery` when layer details are needed. Write tools are not available yet; they can be added later with token permissions and audit.

## Security notes

- MCP tools use only the project API token; they never read the Lanhu cookie or Figma token.
- The Lantu server does not call a model, but tool results (design data, comments, delivery data) enter the context of the agent/model chosen by the user.
- Do not upload sensitive designs to a public demo; use HTTPS for remote `/mcp` and keep the token safe.
- All current tools are read-only and do not modify designs, comments, or project data.
- OAuth-issued read-only tokens can be viewed and revoked in Project settings → Developer.
