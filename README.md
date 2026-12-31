# AI Registry

Maintain model, MCP and agent inputs in `data/`. The build writes public snapshots and checksums to `dist/`. AI Gateway, Arca, and Free consume the public files in `dist/`. The model catalog follows Models.dev. Provider IDs are top-level keys, and each provider's `models` object uses the exact upstream API model IDs as keys.

| Public artifacts                                                                                    | Consumers                                                                     |
| --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `dist/models/api.json`, `models.json`, `catalog.json`                                               | Strict Models.dev V1 providers, model metadata and the combined pair          |
| `dist/models/definitions.json`                                                                      | Registry lookup for V2 lab metadata and models, including V2-only definitions |
| `dist/models/coverage.json`                                                                         | Fields that keep a provider or deployment out of the strict view              |
| `dist/models/index.json`, `providers/<id>.json`, `packs/<pack>.jsonl`                               | Application v4 incremental and bulk downloads                                 |
| [`dist/models/icons/`](./dist/models/icons) and [icon manifest](./dist/models/icons.sha256)         | AI Gateway, Arca                                                              |
| [`dist/mcps/servers.json`](./dist/mcps/servers.json) and [SHA-256](./dist/mcps/servers.json.sha256) | AI Gateway, Arca, and other consumers of the MCP Registry data format         |

Fetch these files from `https://raw.githubusercontent.com/Scoheart/ai-registry/main/` followed by the path in the table. To pin a release, use the same full Git commit SHA in the JSON, checksum, and icon URLs. The checksum covers the exact JSON bytes. Each line of the icon manifest contains the lowercase SHA-256, two spaces, and the icon filename from the provider's `icon` field.

## Agent configuration profiles

Edit `data/agents/configurations/<agent-id>.json` for a single client. The shared index in `data/agents/configuration-index.json` owns instruction profiles, plugin host locations and launch-only entries. Run `npm run build:agents` to produce [configurations.json](./dist/agents/configurations.json) and its [SHA-256 checksum](./dist/agents/configurations.json.sha256).

Version 1 declares model and MCP paths, skill targets and aliases, subagents, hooks, startup definitions, plugin hosts, launch candidates and instruction discovery. A missing capability has no declared contract. Consumers resolve home-relative templates and any supported environment overrides locally. A path alone grants no write permission. Only metadata from reviewed sources belongs here. Never upload user files, credentials, installation state, settings values or local overrides.

Agent Gateway pins a Registry commit, verifies the digest and generates the resource files used by the native app and CLI. The public model, MCP and offer formats remain independent.

## Free model flags

### Public free quotas

The application catalog uses [provider quota pools](./data/models/quotas/) alongside the existing deployments. The strict Models.dev exports keep their upstream shape. The family list also includes `sov-omni-mini` from Models.dev revision `adfae62a947cb5c7bdbf073c569e9b9efedf8fd6`.

Each free deployment carries `free_quota`. A pool ID is local to a provider. The models listed in one pool share its policy. Limits within a plan apply together. Plans are alternatives and must never be summed. A one-time grant may specify `valid_days` from activation. A calendar reset requires its time zone. A rolling window has no calendar time zone. Keep additional eligibility requirements and caveats in `free_conditions` and a public cutoff in `free_until`. The policy contains no customer balances or account state.

- `verified` requires a reviewed public HTTPS source, UTC check date, explicit overage behavior and exact amounts for any published limits. Zero price alone does not establish eligibility.
- `documented` captures collected terms. An unquantified benefit can use `amount = "undisclosed"`. Keep unconfirmed scope and period as `unknown`.
- `unknown` distinguishes missing and unresolved terms. Never substitute zero or unlimited. New free models without a rule receive this status automatically. The compiler rejects dangling targets, overlapping pools, non-free targets and inconsistent policies.
- Offers can carry an independent policy, including grants for other products. Associate model quotas only through exact published provider and deployment IDs. See [xKiro](./data/models/quotas/xkiro.toml) for alternative plans and [Rapid Router](./data/models/quotas/rapid-router.toml) for multiple limits.

When editing [the contract](./src/free-quota.ts), publish matching standalone validators in AI Gateway, Free and Agent Gateway. The TypeScript consumers copy the module. Node build scripts use its type-stripped JavaScript. Validate all four against the exact same snapshot before release.

Each v4 index entry, provider shard and corresponding pack row carries the same three model statistics. Filter providers by `has_free_models`. The `free` flag belongs only to model deployments. Declare it in the model extension TOML and keep all derived fields out of provider source files.

| Field              | Meaning                                                                     |
| ------------------ | --------------------------------------------------------------------------- |
| `has_free_models`  | At least one model has an explicit `free: true` flag.                       |
| `free_model_count` | Number of such model IDs after applying overrides and exclusions.           |
| `all_models_free`  | The provider lists at least one model and every listed model has that flag. |

Counts reflect explicit catalog labels even on expired or deprecated deployments. Prices, ID suffixes and offer records do not set the flags. Check model status, `free_conditions` and `free_until` at use time.

The optional provider `free_until` is the latest deadline among its explicitly labeled free models. It is omitted when there are no such models or any of them has no known deadline. A date includes the entire UTC day and a timestamp is exclusive.

## Public offers for Free

| Authoritative records          | Generated JSON array      |
| ------------------------------ | ------------------------- |
| `data/models/offers/<id>.json` | `dist/models/offers.json` |
| `data/mcps/offers/<id>.json`   | `dist/mcps/offers.json`   |
| `data/agents/offers/<id>.json` | `dist/agents/offers.json` |

One record per offer, including archived offers. Use the existing ID and filename when updating a record. Record `id`, `title`, `summary`, `url`, `collected_at`, `expired` and `deadline` (null when unknown). Keep the public allowance, reset cycle, restrictions and sources in `free_terms`, `summary` and evidence links. Only set `provider_id` and `model_ids` when confirmed. Use `section` on MCP offers to choose the existing Free display section (`provider` or `agent`). An API or agent that incidentally supports MCP stays in its primary category. No cross-posting.

Run `npm run build:offers` to generate all three feeds and their adjacent SHA-256 files without refreshing Models.dev. Free consumes these snapshots at build time. The model and MCP protocol catalogs retain their formats. Compute and VPS records remain in Free.

## Where the data comes from

| Source                                               | Role                                                                                          |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| [Models.dev](https://models.dev/api.json?type=all)   | Base catalog of providers and upstream model IDs                                              |
| [`data/models/labs/`](./data/models/labs/)           | Models.dev lab metadata                                                                       |
| [`data/models/models/`](./data/models/models/)       | Reviewed Models.dev V2 lab model definitions and benchmarks                                   |
| [`data/models/providers/`](./data/models/providers/) | Provider additions, protocol connections, model metadata and exclusions applied to Models.dev |
| [`data/models/icons/`](./data/models/icons)          | Source icon files referenced by the provider overlay                                          |
| [`data/mcps/servers.json`](./data/mcps/servers.json) | MCP Registry descriptors and installation hints                                               |
| [`dist/`](./dist)                                    | Generated catalogs, icons, and checksums                                                      |

## Add or update a record

A build reads one [Models.dev V1 provider map](https://models.dev/api.json?type=all), validates it against the [pinned upstream schemas](./src/models-dev/README.md), then applies reviewed local changes. [The design notes](./docs/models-dev.md) describe both views and the upstream refresh process. [The migration inventory](./docs/customizations.md) lists local additions and overrides. The default build refreshes hosted offerings. Lab facts and schemas are pinned so a remote update cannot replace reviewed local source files.

Each provider directory under `data/models/providers/` contains a **sparse patch**. Complete public records must pass the upstream schema before they enter `api.json`. Incomplete public entries remain available to AI Gateway, Arca and Free when they pass application validation. For each omitted provider, `coverage.json` records the affected field paths in `[id].provider`. Deployment issues appear in `[id].models[modelId]`. A provider issue applies to all of its deployments. Keep unknown facts absent. Never infer a release date, SDK, environment variable or capability just to pass validation.

| Location under `data/models/`           | Contents                                                                                                                 |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `labs/<lab>/lab.toml`                   | V2 lab name and description when provided by the lab                                                                     |
| `models/<lab>/<model>.toml`             | V2 model facts, capabilities, MIME types, limits, release dates and benchmark sources                                    |
| `providers/<id>/provider.toml`          | Provider name, documentation, API, SDK and public environment variable names. Leave empty to inherit all upstream fields |
| `providers/<id>/models/<path>.toml`     | V2 authored deployment fields including optional `base_model`, capability changes and tiered prices                      |
| `providers/<id>/gateway.toml`           | Provider extensions, aliases, icons, connection order, authentication policy and exclusions                              |
| `providers/<id>/extensions/<path>.toml` | Optional deployment extensions including free access, exclusions and values outside the upstream vocabulary              |

The two extension files use `version = 1`. Keep an extension alongside its matching model and put each value in one place. A provider or model ID retained in an extension must match the path. Model, lab and deployment files use `schema = 2`. Provider metadata follows upstream's unversioned `provider.toml` layout. The examples below describe a synthetic deployment.

`providers/example/provider.toml`

```toml
name = "Example"
doc = "https://example.com/docs"
api = "https://api.example.com/v1"
npm = "@ai-sdk/openai-compatible"
env = ["EXAMPLE_API_KEY"]
```

`providers/example/gateway.toml`

```toml
version = 1
aliases = ["example-ai"]

[[connections]]
protocol = "openai-compatible"
base_url = "https://api.example.com/v1"
auth_required = true
```

`providers/example/models/org/example-1.0.toml`

```toml
schema = 2
base_model = "openai/gpt-4o"
limit = { context = 32000, output = 4096 }

[cost.text.input]
price = 0

[cost.text.output]
price = 0
```

`providers/example/extensions/org/example-1.0.toml`

```toml
version = 1
free = true
free_conditions = "Limited to eligible accounts"
```

Only reference a base when the hosted identity is verified. Tables merge recursively. Arrays and scalars replace inherited values. `base_model_omit` removes inherited paths such as `limit.input`. The resolved deployment then patches the upstream offering. Use `_existing_only = true` or `_disabled = true` in the matching extension to restrict or exclude entries. Keep dates quoted. Use `_clear = ["base_url"]` on an extension connection for an explicit null. A cleared field cannot also have a value.

The path encodes the exact case-sensitive API ID. A slash separates directories. Uppercase bytes and punctuation such as colons use uppercase percent escapes so case-only variants remain distinct on macOS. Generate the path from the repository root with the following command.

```sh
node --input-type=module -e 'import { modelFile } from "./src/model-source.ts"; console.log(modelFile(process.argv[1]))' 'Org/V2.3:free'
```

The snapshot can include public API routes, model-list and documentation URLs, model capabilities, limits, and prices. Local endpoint templates use a null base URL in the published directory. Store API keys, private endpoints, and account settings in the consuming application. Arca bundles a checksum-verified projection for desktop, CLI, web, and iOS. Maintain public offers and eligibility in this repository.

Run `npm run lint` before committing model catalog changes. It validates all overlay entries, reports duplicate keys and invalid fields, and checks referenced source icons. The model build runs the same input checks. Keep official API and model evidence in the commit description. `npm run catalog:submit` accepts a JSON document with `provider_id`, official `sources`, and a provider `patch` on stdin from a clean worktree. The command resolves aliases, validates the full catalog and commits only affected TOML files. New model patches can specify `base_model`. Later partial edits preserve each link and its deployment overrides. Change an existing link or omissions directly in the reviewed TOML. A repeated identical patch leaves files untouched. Edits preserve unrelated V2 fields and leading comments. Review annotated field changes directly in TOML. Keep evidence in the commit body. For direct GitHub edits, read the latest provider and affected model files first and submit just the changed TOML files. Reapply any queued patches to these files before publishing.

Automation invokes `npm run catalog:submit -- --verify-evidence`. It checks exact model IDs against the provider's public model list, or confirms the inference endpoint and model IDs against the provider's official documentation. Both authenticated and anonymous model APIs are eligible. Public offers belong in the offer files described above. Keep private account details out of all snapshots.

## Update an MCP server

Edit [`data/mcps/servers.json`](https://github.com/Scoheart/ai-registry/edit/main/data/mcps/servers.json). Each item in `servers` has a standard `server` descriptor. The build validates it against the [pinned MCP server.json Schema](./src/mcp-server.schema.json) and adds the total to `metadata.count`. The resulting static file has the same JSON shape as a complete `GET /v0.1/servers` response. [Generic Registry API Specification](https://github.com/modelcontextprotocol/registry/blob/main/docs/reference/api/generic-registry-api.md)

- Use `server.name` as the stable namespaced identifier and keep one version of each name in the snapshot. Preserve the publisher's name and version where known. Names starting with `com.scoheart/` identify our curated records, whose `server.version` tracks the descriptor revision. Use the package's actual version in `packages[].version` when known.
- Use `remotes` for endpoints, transport, variables and header requirements. Use `packages` for installation details such as npm, PyPI and OCI identifiers, arguments and environment requirements.
- AI Gateway derives short IDs from `com.scoheart/<id>` and reads transport from `remotes` or `packages`. Keep `repository.source` for the hosting platform, such as `github`.
- Reserve `_meta["com.scoheart/catalog"]` for details the standard descriptor cannot express. Gateway hints can specify `auth`, a preferred `remote` index among multiple endpoints or a fallback `transport` when no remote or package is available. Long descriptions and Arca installation recipes stay in the extension. For remote Arca entries, select a `server.remotes` index with `arca.remote`. Do not add a directory source label.
- Keep credential values, private endpoints and user settings in the consuming apps. Declare required inputs using placeholders.

## Provider icons

See the [provider icon research and review guide](docs/provider-icons.md) and [source attribution](data/models/icons/SOURCES.md). Run `npm run audit:icons` for a read-only, offline audit of the verified application snapshot, or `npm run --silent audit:icons -- --json` for JSON. Findings are ordered by model count. Broken references or checksums return a nonzero exit status. Format mismatches and potentially active SVG features are reported separately as review hints.

## Build and publish

Use Node.js 24.11.0 or newer.

```sh
npm ci --ignore-scripts
npm run check
npm run build
npm run audit:icons
npm test
```

The build combines Models.dev with the registry sources, validates MCP records and writes
public artifacts to `dist/models/` and `dist/mcps/`. It publishes referenced icons.
Use `npm run build:mcps` for the MCP snapshot alone. Use `--source` for a local
upstream input and `--output-dir` for an isolated full model build.

```sh
npm run build -- --source /path/to/models-dev.json --output-dir /tmp/registry-models
```

The combined catalog contains `models` and `providers`. Resolve standard
`canonical_model_id` values against `models.json`. Application shards reference
`definitions.json` under `models` because their IDs can include V2-only models.
Icons and offers are independent. Standard exports exclude arbitrary headers and
request bodies. Environment entries in the standard view are variable names only.
The registry does not publish an experimental V2 HTTP API.

The application entry point is `index.json` with `version: 3`. Verify
`index.json.sha256` against the exact index bytes. Each `providers[id]` entry
contains `id`, `name`, optional `doc`, `aliases` and `search_names`, the full
lowercase SHA-256 `hash`, `bytes`, `model_count`, `types`, `pack` and the free model flags above. Resolve aliases
through the index and fetch `providers/<id>.json` by the canonical provider ID.
Verify the exact UTF-8 bytes and length before replacing cached content. Drop
providers removed from the verified index.

The builder and readers require v4. Verify each consumer against the same immutable v4 commit. Roll back using a matching prior application and data snapshot together.

For bulk downloads, `pack` is the first lowercase hexadecimal character of the
SHA-256 of the UTF-8 provider ID. Fetch `packs/<pack>.jsonl` for one of the 16
values `0` through `f`. Each pack concatenates the exact shard bytes, including
their LF terminators, in ASCII provider ID order. Use index byte counts and
hashes to verify each segment. There are no headers, extra lines or trailers.
Read the index, checksums, shards, packs and definitions at the same Git commit.

The [refresh workflow](./.github/workflows/refresh.yml) runs on relevant pushes to `main`, daily, and when dispatched manually on `main`. It rebuilds the files, runs the tests, and commits only the generated files under `dist/`.

The compiler is adapted from the AI Gateway catalog compiler. See [Models.dev's MIT license](https://github.com/anomalyco/models.dev/blob/dev/LICENSE), [the included license](./LICENSE) and [the pinned MCP Registry schema's license](./src/mcp-server.schema.LICENSE).

## Refresh checks

The publishing build verifies the checked-in index, shards and packs before comparing the candidate catalog. Use `--output-dir` with a separate directory to inspect a candidate. A directory without an index is treated as an initial build. Explicit `_disabled` entries and migrations through `aliases` are respected. An empty model catalog or conflicting provider aliases block publication. Missing providers, unusually large model or base price losses, lost context tiers and default route changes are warnings, not release blockers. Input validation, credential protections, and referenced icon and MCP validation still apply.

For model submissions, provide explicit `connections` or a supported SDK with the API URL. A documentation page belongs in `doc`. Only set `models_url` for an actual model list on the primary origin. An inferred list address is a candidate, not proof of availability. Missing capabilities remain unknown. Context pricing uses `cost.tiers` when present, with `context_over_200k` retained for older consumers.

Pull requests run read-only validation. Single-commit MCP data updates rebuild only the MCP snapshot, and single-commit offer updates rebuild only the three offer snapshots. A retry against a changed main branch rebuilds all catalogs.

### Agent Gateway directory

`npm run build:agents` also publishes [gateway.json](./dist/agents/gateway.json) and its [checksum](./dist/agents/gateway.json.sha256). Edit the files under `data/agents/gateway/` to maintain discovery-only clients, backend identities, provider policies, protocol paths and reusable templates. Promote an identity to a native configuration by removing its discovery entry and adding its configuration in the same change. Backend identities carry display labels and client IDs. Executable selection, write access and model availability stay under local adapter control.

[Agent links](./data/agents/gateway/links.json) must cover the exact union of native and discovery IDs. Each record has a website, access kind and URL, docs, an optional public GitHub repository (null if unconfirmed) and capability guides. Use download for distribution pages, install for setup instructions, readme for repository guidance, web for hosted tools, product for general product pages and directory when only a catalog listing can be verified. Label third-party listings as such. Never substitute a similarly named repository. Native MCP, skill and subagent evidence supplies missing guides at build time. Keep links public, credential-free and independent of local overrides. Run `npm run build:agents` and `npm test` after editing.

Desktop and CLI pin this directory, the native configuration profiles, the model index and packs, and the MCP catalog to one commit. Runtime consumes a checked projection of the backend identities from that revision. Template selection produces a draft for review. Hooks and plugin selectors are limited to the declared kinds and sources. Personal configurations, accounts, credentials, assignments and activity stay on the device.
