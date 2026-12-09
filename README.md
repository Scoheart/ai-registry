# AI Registry

Maintain MCP entries in `data/mcps/` and provider overrides in `overlay-providers.json`. AI Gateway, Arca, and Free consume the public files in `dist/`. The model catalog follows Models.dev. Provider IDs are top-level keys, and each provider's `models` object uses the exact upstream API model IDs as keys.

| Public artifacts | Consumers |
| --- | --- |
| [`dist/models/model-providers.json`](./dist/models/model-providers.json) and [SHA-256](./dist/models/model-providers.json.sha256) | AI Gateway, Arca, Free |
| [`dist/models/icons/`](./dist/models/icons) and [icon manifest](./dist/models/icons.sha256) | AI Gateway, Arca |
| [`dist/mcps/servers.json`](./dist/mcps/servers.json) and [SHA-256](./dist/mcps/servers.json.sha256) | AI Gateway, Arca, and other consumers of the MCP Registry data format |

Fetch these files from `https://raw.githubusercontent.com/Scoheart/ai-registry/main/` followed by the path in the table. To pin a release, use the same full Git commit SHA in the JSON, checksum, and icon URLs. The checksum covers the exact JSON bytes. Each line of the icon manifest contains the lowercase SHA-256, two spaces, and the icon filename from the provider's `icon` field. The build also generates compatibility copies at `data/model-providers.json` and `data/model-providers.json.sha256`. Root `icons/` is the icon source and continues to serve existing installations.

## Where the data comes from

| Source | Role |
| --- | --- |
| [Models.dev](https://models.dev/api.json?type=all) | Base catalog of providers and upstream model IDs |
| [`overlay-providers.json`](./overlay-providers.json) | Provider additions, protocol connections, model metadata and exclusions applied to Models.dev |
| [`icons/`](./icons) | Source icon files referenced by the provider overlay |
| [`data/mcps/servers.json`](./data/mcps/servers.json) | Shared MCP Registry records and compatibility metadata |
| [`dist/`](./dist) | Generated catalogs, icons, and checksums |

## Add or update a record

Edit `overlay-providers.json` using the canonical provider ID. Use the documented API ID for each model, preserving slashes and casing. Give each new standalone provider or model a `name`, or set `"_existing_only": true` when patching an upstream Models.dev entry. Set `"_disabled": true` on a provider or model to exclude it.

```json
{
  "example-provider": {
    "name": "Example Provider",
    "api": "https://api.example.com/v1",
    "models": {
      "org/example-model": {
        "name": "Example Model",
        "limit": { "context": 32000, "output": 4096 }
      }
    }
  }
}
```

The snapshot can include public API routes, model-list and documentation URLs, model capabilities, limits, and prices. Local endpoint templates use a null base URL in the published directory. Store API keys, private endpoints, and account settings in the consuming application. Arca bundles a checksum-verified projection for desktop, CLI, web, and iOS. Keep offer and eligibility details specific to Free in the Free repository.

Run `npm run lint` before committing model catalog changes. It validates all overlay entries, reports duplicate keys and invalid fields, and checks referenced source icons. The model build runs the same input checks. Keep official API and model evidence in the commit description. `npm run catalog:submit` accepts a JSON document with `provider_id`, official `sources`, and a provider `patch` on stdin from a clean worktree. It validates and commits only the overlay, retaining unrelated providers and model fields.

Automation invokes `npm run catalog:submit -- --verify-evidence`. It checks exact model IDs against the provider's public model list, or confirms the inference endpoint and model IDs against the provider's official documentation. Both authenticated and anonymous model APIs are eligible. Free offers and account-specific eligibility belong in the Free repository.

## Update an MCP server

Edit [`data/mcps/servers.json`](https://github.com/Scoheart/ai-registry/edit/main/data/mcps/servers.json). Each item in `servers` has a standard `server` descriptor. The build validates it against the [pinned MCP server.json Schema](./src/mcp-server.schema.json) and adds the total to `metadata.count`. The resulting static file has the same JSON shape as a complete `GET /v0.1/servers` response. [Generic Registry API Specification](https://github.com/modelcontextprotocol/registry/blob/main/docs/reference/api/generic-registry-api.md)

- Use `server.name` as the stable namespaced identifier and keep one version of each name in the snapshot. Preserve the publisher's name and version where known. Names starting with `com.scoheart/` identify our curated records, whose `server.version` tracks the descriptor revision. Use the package's actual version in `packages[].version` when known.
- Use `remotes` for endpoints, transport, variables and header requirements. Use `packages` for installation details such as npm, PyPI and OCI identifiers, arguments and environment requirements.
- Use the optional `_meta["com.scoheart/catalog"]` extension for existing Gateway IDs, directory classifications, long descriptions and Arca compatibility details. A Gateway `remote` index selects a fixed endpoint. Arca can select a standard `remote` or `package` by index. Preserve existing IDs and installation behavior. Add a fallback recipe only when standard fields cannot preserve it.
- Keep credential values, private endpoints and user settings in the consuming apps. Declare required inputs using placeholders.

The old `mcp-presets.json` and `registry.json` files are retained as frozen snapshots for already released clients.

## Build and publish

Use Node.js 24.11.0 or newer.

```sh
npm ci --ignore-scripts
npm run lint
npm run build
npm test
```

The build fetches Models.dev, reads the model overlay and MCP source, and updates the shared model and MCP artifacts in `dist/` and the legacy model copies. Use `npm run build:mcps` to build just the shared MCP Registry snapshot and checksum. Use `--source` to build from a local copy of the upstream JSON and `--output` to write the model snapshot and checksum to a separate destination.

```sh
npm run build -- --source /path/to/models-dev.json --output /tmp/model-providers.json
```

The [refresh workflow](./.github/workflows/refresh.yml) runs on relevant pushes to `main`, daily, and when dispatched manually on `main`. It rebuilds the files, runs the tests, and commits updated artifacts.

The compiler is adapted from the AI Gateway catalog compiler. See [Models.dev's MIT license](https://github.com/anomalyco/models.dev/blob/dev/LICENSE), [the included license](./LICENSE) and [the pinned MCP Registry schema's license](./src/mcp-server.schema.LICENSE).
