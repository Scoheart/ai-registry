# Model Providers

AI Gateway, Arca, and Free consume the public catalogs published by this repository. The model catalog follows Models.dev. Provider IDs are top-level keys, and each provider's `models` object uses the exact upstream API model IDs as keys.

| Public artifacts | Consumers |
| --- | --- |
| [`dist/models/model-providers.json`](./dist/models/model-providers.json) and [SHA-256](./dist/models/model-providers.json.sha256) | AI Gateway, Arca, Free |
| [`dist/models/icons/`](./dist/models/icons) and [icon manifest](./dist/models/icons.sha256) | AI Gateway, Arca |
| [`dist/mcps/mcp-presets.json`](./dist/mcps/mcp-presets.json) and [SHA-256](./dist/mcps/mcp-presets.json.sha256) | AI Gateway |
| [`dist/mcps/registry.json`](./dist/mcps/registry.json) and [SHA-256](./dist/mcps/registry.json.sha256) | Arca |

Fetch these files from `https://raw.githubusercontent.com/Scoheart/model-providers/main/` followed by the path in the table. To pin a release, use the same full Git commit SHA in the JSON, checksum, and icon URLs. The checksum covers the exact JSON bytes. Each line of the icon manifest contains the lowercase SHA-256, two spaces, and the icon filename from the provider's `icon` field. The original `data/` snapshot and root `icons/` paths remain available for existing installations.

## Where the data comes from

| Source | Role |
| --- | --- |
| [Models.dev](https://models.dev/api.json?type=all) | Base catalog of providers and upstream model IDs |
| [`overlay-providers.json`](./overlay-providers.json) | Unified provider overlay on top of Models.dev — additions, multi-protocol connections, icons, corrections, and exclusions (same `Record<providerId, Provider>` Map format) |
| [`mcps/servers.json`](./mcps/servers.json) | Shared MCP directory and optional Arca configuration templates |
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

## Update an MCP server

Edit [`mcps/servers.json`](https://github.com/Scoheart/model-providers/edit/main/mcps/servers.json) and preserve the stable `id` for an existing entry. A directory record can include its public endpoint, transport, authentication type, and documentation URL. Add an `arca` object when there is a public configuration template for Arca. The generated Gateway directory includes the public metadata. The generated Arca registry includes the templates and their descriptions and tags. Keep real credentials, configured installations, account-specific endpoints, OAuth tokens, and call records in each consuming application. Use credential placeholders in public templates.

## Build and publish

Use Node.js 24.11.0 or newer.

```sh
npm ci --ignore-scripts
npm run build
npm test
```

The build fetches Models.dev and regenerates both directories in `dist/` and the legacy model snapshot. Use `npm run build:mcps` for MCP updates alone. Use `--source` to build from a local copy of the upstream JSON and `--output` to write the model snapshot and checksum to a separate destination.

```sh
npm run build -- --source /path/to/models-dev.json --output /tmp/model-providers.json
```

The [refresh workflow](./.github/workflows/refresh.yml) runs on relevant pushes to `main`, daily, and when dispatched manually on `main`. It rebuilds the files, runs the tests, and commits updated artifacts.

The compiler is adapted from the AI Gateway catalog compiler. See [Models.dev's MIT license](https://github.com/anomalyco/models.dev/blob/dev/LICENSE) and [the included license](./LICENSE).
