# AI Registry

Maintain model, MCP and agent inputs in `data/`. The build writes public snapshots and checksums to `dist/`. AI Gateway, Arca, and Free consume the public files in `dist/`. The model catalog follows Models.dev. Provider IDs are top-level keys, and each provider's `models` object uses the exact upstream API model IDs as keys.

| Public artifacts | Consumers |
| --- | --- |
| [`dist/models/model-providers.json`](./dist/models/model-providers.json) and [SHA-256](./dist/models/model-providers.json.sha256) | AI Gateway, Arca, Free |
| [`dist/models/icons/`](./dist/models/icons) and [icon manifest](./dist/models/icons.sha256) | AI Gateway, Arca |
| [`dist/mcps/servers.json`](./dist/mcps/servers.json) and [SHA-256](./dist/mcps/servers.json.sha256) | AI Gateway, Arca, and other consumers of the MCP Registry data format |

Fetch these files from `https://raw.githubusercontent.com/Scoheart/ai-registry/main/` followed by the path in the table. To pin a release, use the same full Git commit SHA in the JSON, checksum, and icon URLs. The checksum covers the exact JSON bytes. Each line of the icon manifest contains the lowercase SHA-256, two spaces, and the icon filename from the provider's `icon` field.

## Public offers for Free

| Authoritative records | Generated JSON array |
| --- | --- |
| `data/models/offers/<id>.json` | `dist/models/offers.json` |
| `data/mcps/offers/<id>.json` | `dist/mcps/offers.json` |
| `data/agents/offers/<id>.json` | `dist/agents/offers.json` |

One record per offer, including archived offers. Use the existing ID and filename when updating a record. Record `id`, `title`, `summary`, `url`, `collected_at`, `expired` and `deadline` (null when unknown). Keep the public allowance, reset cycle, restrictions and sources in `free_terms`, `summary` and evidence links. Only set `provider_id` and `model_ids` when confirmed. Use `section` on MCP offers to choose the existing Free display section (`provider` or `agent`). An API or agent that incidentally supports MCP stays in its primary category. No cross-posting.

Run `npm run build:offers` to generate all three feeds and their adjacent SHA-256 files without refreshing Models.dev. Free consumes these snapshots at build time. The model and MCP protocol catalogs retain their formats. Compute and VPS records remain in Free.

## Where the data comes from

| Source | Role |
| --- | --- |
| [Models.dev](https://models.dev/api.json?type=all) | Base catalog of providers and upstream model IDs |
| [`data/models/overlay-providers.json`](./data/models/overlay-providers.json) | Provider additions, protocol connections, model metadata and exclusions applied to Models.dev |
| [`data/models/icons/`](./data/models/icons) | Source icon files referenced by the provider overlay |
| [`data/mcps/servers.json`](./data/mcps/servers.json) | MCP Registry descriptors and installation hints |
| [`dist/`](./dist) | Generated catalogs, icons, and checksums |

## Add or update a record

Edit [`data/models/overlay-providers.json`](./data/models/overlay-providers.json) using the canonical provider ID. Use the documented API ID for each model, preserving slashes and casing. Give each new standalone provider or model a `name`, or set `"_existing_only": true` when patching an upstream Models.dev entry. Set `"_disabled": true` on a provider or model to exclude it.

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

The snapshot can include public API routes, model-list and documentation URLs, model capabilities, limits, and prices. Local endpoint templates use a null base URL in the published directory. Store API keys, private endpoints, and account settings in the consuming application. Arca bundles a checksum-verified projection for desktop, CLI, web, and iOS. Maintain public offers and eligibility in this repository.

Run `npm run lint` before committing model catalog changes. It validates all overlay entries, reports duplicate keys and invalid fields, and checks referenced source icons. The model build runs the same input checks. Keep official API and model evidence in the commit description. `npm run catalog:submit` accepts a JSON document with `provider_id`, official `sources`, and a provider `patch` on stdin from a clean worktree. It validates and commits only the overlay, retaining unrelated providers and model fields.

Automation invokes `npm run catalog:submit -- --verify-evidence`. It checks exact model IDs against the provider's public model list, or confirms the inference endpoint and model IDs against the provider's official documentation. Both authenticated and anonymous model APIs are eligible. Public offers belong in the offer files described above. Keep private account details out of all snapshots.

## Update an MCP server

Edit [`data/mcps/servers.json`](https://github.com/Scoheart/ai-registry/edit/main/data/mcps/servers.json). Each item in `servers` has a standard `server` descriptor. The build validates it against the [pinned MCP server.json Schema](./src/mcp-server.schema.json) and adds the total to `metadata.count`. The resulting static file has the same JSON shape as a complete `GET /v0.1/servers` response. [Generic Registry API Specification](https://github.com/modelcontextprotocol/registry/blob/main/docs/reference/api/generic-registry-api.md)

- Use `server.name` as the stable namespaced identifier and keep one version of each name in the snapshot. Preserve the publisher's name and version where known. Names starting with `com.scoheart/` identify our curated records, whose `server.version` tracks the descriptor revision. Use the package's actual version in `packages[].version` when known.
- Use `remotes` for endpoints, transport, variables and header requirements. Use `packages` for installation details such as npm, PyPI and OCI identifiers, arguments and environment requirements.
- AI Gateway derives short IDs from `com.scoheart/<id>` and reads transport from `remotes` or `packages`. Keep `repository.source` for the hosting platform, such as `github`.
- Reserve `_meta["com.scoheart/catalog"]` for details the standard descriptor cannot express. Gateway hints can specify `auth`, a preferred `remote` index among multiple endpoints or a fallback `transport` when no remote or package is available. Long descriptions and Arca installation recipes stay in the extension. For remote Arca entries, select a `server.remotes` index with `arca.remote`. Do not add a directory source label.
- Keep credential values, private endpoints and user settings in the consuming apps. Declare required inputs using placeholders.

## Build and publish

Use Node.js 24.11.0 or newer.

```sh
npm ci --ignore-scripts
npm run lint
npm run build
npm test
```

The build combines Models.dev with the model overlay, validates the MCP records, and writes the results to `dist/models/` and `dist/mcps/`. It publishes only the icons referenced by the compiled catalog. Use `npm run build:mcps` to build just the shared MCP Registry snapshot and checksum. Use `--source` to build from a local copy of the upstream JSON and `--output` to write the model snapshot and checksum to a separate destination.

```sh
npm run build -- --source /path/to/models-dev.json --output /tmp/model-providers.json
```

The [refresh workflow](./.github/workflows/refresh.yml) runs on relevant pushes to `main`, daily, and when dispatched manually on `main`. It rebuilds the files, runs the tests, and commits only the generated files under `dist/`.

The compiler is adapted from the AI Gateway catalog compiler. See [Models.dev's MIT license](https://github.com/anomalyco/models.dev/blob/dev/LICENSE), [the included license](./LICENSE) and [the pinned MCP Registry schema's license](./src/mcp-server.schema.LICENSE).

## Refresh checks

The publishing build compares the candidate model catalog with the checked-in snapshot before writing any artifacts. Use `--output` with a separate destination to inspect a candidate. Explicit `_disabled` entries and migrations through `aliases` are respected. An empty model catalog or conflicting provider aliases block publication. Missing providers, unusually large model or base price losses, lost context tiers and default route changes are warnings, not release blockers. Input validation, credential protections, and referenced icon and MCP validation still apply.

For model submissions, provide explicit `connections` or a supported SDK with the API URL. A documentation page belongs in `doc`. Only set `models_url` for an actual model list on the primary origin. An inferred list address is a candidate, not proof of availability. Missing capabilities remain unknown. Context pricing uses `cost.tiers` when present, with `context_over_200k` retained for older consumers.

Pull requests run read-only validation. Single-commit MCP data updates on main can rebuild the MCP snapshot independently. A retry against a changed main branch rebuilds both catalogs.
