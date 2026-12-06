# AGENTS.md — Model Providers

This independent repository publishes shared model and MCP catalogs for AI Gateway, Arca, and Free. See [README.md](./README.md) for consumer URLs, editing examples, and setup.

## Where to make changes

- Maintain all provider additions, multi-protocol connections, icons, corrections, and exclusions in `overlay-providers.json` using the same Models.dev-compatible `Record<providerId, Provider>` Map format as `data/model-providers.json`. Preserve canonical provider IDs and exact upstream model IDs. Confirm model names, routes, and limits against public provider documentation. Keep service credentials, private endpoints, saved connections, and account and tenant settings in the consuming applications. Keep Free-specific offer and eligibility details in the Free repository.
- Update `src/compile.ts` for validation, alias resolution, and merge behavior. Update `src/public-catalog.ts` for output fields and URL filtering. Review how AI Gateway and Free consume the catalog before changing its public fields, IDs, or URLs.
- Maintain the public MCP directory and Arca templates in `mcps/servers.json`. Preserve MCP IDs and use credential placeholders. Build the two MCP projections with `npm run build:mcps`.
- Make catalog changes in the compiler or its inputs. Regenerate the snapshots and checksums through `npm run build`, or use `npm run build:mcps` for MCP-only changes.

## Verify changes

- Use Node.js 24.11.0 or newer and install with `npm ci --ignore-scripts`. Run `npm test` before handing off changes that affect catalog output.
- To verify output without replacing the checked-in snapshot, run `npm run build -- --output /tmp/model-providers.json`. Add `--source <file>` to use a local Models.dev input for an offline build.
- Review generated output for public data only. Use credential-free fixtures and keep API keys, access tokens, and secret-bearing URL parameters outside the catalog and logs.
- The refresh workflow owns scheduled publication of `dist/models/`, `dist/mcps/`, and the legacy model snapshot. Run Git operations in this repository and follow the current task's delivery scope.
