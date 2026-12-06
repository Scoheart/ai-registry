# Model Providers

AI Gateway and Free read this repository's public provider and model directory. It keeps the Models.dev map structure, with provider IDs as top-level keys and original upstream model IDs under each provider's `models` object.

- [Edit shared providers and models](https://github.com/Scoheart/model-providers/edit/main/overrides.json)
- [Public snapshot](https://raw.githubusercontent.com/Scoheart/model-providers/main/data/model-providers.json)
- [SHA-256](https://raw.githubusercontent.com/Scoheart/model-providers/main/data/model-providers.json.sha256)

Edit `overrides.json` to add or update public records. An Arca-only provider can receive new model entries by ID. Use each model's documented API ID as the map key. Keep Free offer details in the Free repository and Gateway account settings in the Gateway. Public snapshots include provider names, approved metadata, and HTTPS endpoints. Local endpoint templates use a null base URL in the published directory.

GitHub Actions builds and validates the snapshot on relevant changes and once a day. The published snapshot and checksum live in `data/`. The `main` URL tracks the latest successful snapshot. Use a commit SHA in the raw URL to pin a revision. The original root URLs mirror the same files for deployed readers during migration.

```sh
npm ci
npm test
npm run build
```

Models.dev provides the base metadata. `arca-providers.json` comes from the public [Arca provider registry](https://github.com/Scoheart/arca/blob/main/packages/data/ArcaProviders.json). The compiler is adapted from the AI Gateway catalog compiler and publishes the public fields used by the two consumers. See [Models.dev's MIT license](https://github.com/anomalyco/models.dev/blob/dev/LICENSE) and [the included license](./LICENSE).
