# WebMCP

Thoughtjar uses `webmcpx` to expose three read-only tools for the current page:

- `get_page_context`: page title, description, and headings.
- `search_page`: search visible page content.
- `fetch_as_markdown`: read the main content as Markdown.

The shared `TRPCReactProvider` mounts `WebMCP` once, covering both the edge SPA
and Next.js. Browser-only imports install the W3C polyfill when needed, preserve
native WebMCP, and unregister tools on unmount. These tools read the page the
visitor can already see; they do not add account access or mutation endpoints.
The edge packager serves the bundled search engine with `application/wasm`.

## Local verification

With the local app running, substitute its URL below:

```sh
npx webmcpx lint src/ --format json
npx webmcpx tools http://127.0.0.1:8787/
npx webmcpx call http://127.0.0.1:8787/privacy search_page '{"query":"recordings"}'
```

Expect **3 WebMCP tools registered by the site**, rather than only the CLI's
fallback tools. The linter has no custom tool definitions to inspect because
this integration registers the package's standard tools.

Verified locally on port 8790: CLI discovery and search, plus direct calls to
all three tools in a fresh Chromium without an injected polyfill. Lint,
TypeScript, Next.js and edge builds, all 105 tests, and the packaged edge smoke
checks passed. Production verification requires deploying this change.

Reference: <https://webmcpx.dev/llms.txt>.
