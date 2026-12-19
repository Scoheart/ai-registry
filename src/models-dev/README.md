# Models.dev schemas

These files derive from [Models.dev](https://github.com/anomalyco/models.dev), commit
`588754e5a596021523456e4e15a590cd2ab90952`. The upstream MIT license is included in LICENSE.

Sources are `packages/core/src/{schema.ts,schema-v2.ts,family.ts,filter.ts,translate.ts}`.
Imports use the existing `zod/v3` compatibility API and explicit TypeScript extensions.
The filter module retains only MODEL_TYPES. Translation retains pure functions and
omits filesystem and Bun TOML readers. Review upstream changes and rerun compatibility
checks when updating the pinned revision.
