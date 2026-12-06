# Model Providers

AI Gateway, Arca, and Free read this repository's public directory of AI providers and models. The JSON follows the Models.dev layout. Provider IDs are top-level keys, and each provider's `models` object uses the exact upstream API model IDs as keys.

- [Edit shared providers and models](https://github.com/Scoheart/model-providers/edit/main/overlay-providers.json)
- [Public snapshot](https://raw.githubusercontent.com/Scoheart/model-providers/main/data/model-providers.json)
- [SHA-256](https://raw.githubusercontent.com/Scoheart/model-providers/main/data/model-providers.json.sha256)
- Provider icons live in `icons/` and are referenced directly by filename via each provider's `icon` field (no separate alias map).

Use the `main` URLs to follow updates. To pin a revision, replace `main` with the same commit SHA in both the snapshot and checksum URLs. The checksum is the SHA-256 of the exact JSON file bytes.

## Where the data comes from

| Source | Role |
| --- | --- |
| [Models.dev](https://models.dev/api.json?type=all) | Base catalog of providers and upstream model IDs |
| [`overlay-providers.json`](./overlay-providers.json) | Unified provider overlay on top of Models.dev — additions, multi-protocol connections, icons, corrections, and exclusions (same `Record<providerId, Provider>` Map format) |
| [`data/`](./data) | Generated JSON snapshot and its checksum |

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

## Build and publish

Use Node.js 24.11.0 or newer.

```sh
npm ci --ignore-scripts
npm test
npm run build
```

The build fetches Models.dev and writes `data/model-providers.json` and `data/model-providers.json.sha256`. Use `--source` to build from a local copy of the upstream JSON and `--output` to write the generated pair to a separate destination.

```sh
npm run build -- --source /path/to/models-dev.json --output /tmp/model-providers.json
```

The [refresh workflow](./.github/workflows/refresh.yml) runs on relevant pushes to `main`, daily, and when dispatched manually on `main`. It runs the tests, rebuilds the files, and commits the generated pair if either changes.

The compiler is adapted from the AI Gateway catalog compiler. See [Models.dev's MIT license](https://github.com/anomalyco/models.dev/blob/dev/LICENSE) and [the included license](./LICENSE).
