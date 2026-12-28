import { isDeepStrictEqual } from 'node:util';

import { isTable, type Table } from './model-inheritance.ts';
import { ModelTypeV2, ModalitiesV2 } from './models-dev/schema-v2.ts';
import { modelV2ToV1 } from './models-dev/translate.ts';

const applicationFields = new Set(['name', 'type', 'modalities', 'limit', 'reasoning', 'tool_call', 'status', 'cost']);
const extensionFields = new Set([
  'id',
  'free',
  'free_until',
  'free_conditions',
  '_existing_only',
  '_disabled',
  'type',
  'status',
  'modalities',
  'cost',
  'limit',
  'context_over_200k',
]);

// The application uses a deliberately small, public projection of V1. Keep the
// complete authored metadata for the standard export, outside the route policy.
export function applicationFieldsOf(model: Table): Table {
  return Object.fromEntries(Object.entries(model).filter(([key]) => applicationFields.has(key)));
}

function prices(rates: Table) {
  const input: Table = { price: rates.input };
  if (rates.cache_read !== undefined || rates.cache_write !== undefined) {
    const cache: Table = {};
    if (rates.cache_read !== undefined) cache.read = rates.cache_read;
    if (rates.cache_write !== undefined) cache.write = rates.cache_write;
    input.cache = cache;
  }
  const output: Table = { price: rates.output };
  if (rates.reasoning !== undefined) output.reasoning = rates.reasoning;
  return { input, output };
}

function authoredCost(cost: Table) {
  const text = prices(cost);
  if (Array.isArray(cost.tiers)) {
    const overrides = cost.tiers.map((row) => ({
      when: { context: { gt: row.tier.size } },
      ...prices(row),
    }));
    text.input.overrides = overrides.map(({ when, input }) => ({ when, ...input }));
    text.output.overrides = overrides.map(({ when, output }) => ({ when, ...output }));
  }
  return { text };
}

export function splitDeployment(fields: Table) {
  const core: Table = {};
  const extension: Table = {};
  const capabilities: Table = {};
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'base_model' || key === 'base_model_omit' || key === 'name') core[key] = value;
    else if (key === 'reasoning' || key === 'tool_call') {
      capabilities[key === 'tool_call' ? 'tools' : 'reasoning'] = { supported: value };
    } else if (key === 'limit' && value !== null) core.limit = value;
    else if (key === 'type' && ModelTypeV2.safeParse(value).success) {
      core.type = value;
      if (value === 'extraction') core.v2_only = true;
    } else if (key === 'status' && ['alpha', 'beta', 'deprecated'].includes(String(value))) core.status = value;
    else if (key === 'modalities' && isTable(value)) {
      const mapped = Object.fromEntries(
        Object.entries(value).map(([side, modes]) => [
          side,
          Array.isArray(modes) ? modes.map((mode) => (mode === 'pdf' ? 'application/pdf' : mode)) : modes,
        ]),
      );
      const parsed = ModalitiesV2.safeParse(mapped);
      // Custom labels such as 3d, or MIME values that collapse to one V1
      // token, must survive exactly. Never guess a different modality.
      if (parsed.success && isDeepStrictEqual(project({ modalities: mapped }).modalities, value))
        core.modalities = mapped;
      else extension.modalities = value;
    } else if (key === 'cost' && isTable(value) && value.input !== undefined && value.output !== undefined) {
      const { context_over_200k, ...rates } = value;
      const cost = authoredCost(rates);
      if (isDeepStrictEqual(project({ cost }).cost, rates)) {
        core.cost = cost;
        if (context_over_200k !== undefined) extension.context_over_200k = context_over_200k;
      } else extension.cost = value;
    } else extension[key] = value;
  }
  if (Object.keys(capabilities).length) core.capabilities = capabilities;
  return { core, extension };
}

function project(fields: Table, npm?: string) {
  // Validation uses the pinned official AuthoredModelV2 before translating.
  const { id, ...model } = modelV2ToV1({ ...fields, id: 'deployment' }, {}, npm);
  return model;
}

export function readDeployment(core: Table, extension: Table, label: string, npm?: string) {
  if (Object.hasOwn(core, 'id')) throw new Error('The deployment ID comes from its path: ' + label);
  let standard: Table;
  try {
    standard = project(core, npm);
  } catch {
    throw new Error('Invalid Models.dev V2 deployment: ' + label);
  }
  const { base_model, base_model_omit } = standard;
  const fields = applicationFieldsOf(standard);
  // Preserve V2-only type labels for apps even when the V1 translator omits them.
  if (core.type !== undefined) fields.type = core.type;
  if (base_model !== undefined) fields.base_model = base_model;
  if (base_model_omit !== undefined) fields.base_model_omit = base_model_omit;
  for (const [key, value] of Object.entries(extension)) {
    if (!extensionFields.has(key) || Object.hasOwn(core, key) || Object.hasOwn(fields, key)) {
      throw new Error('Unsupported or conflicting extension field ' + key + ' in ' + label);
    }
    if (key === 'context_over_200k') {
      if (!isTable(fields.cost)) throw new Error('Missing deployment prices in ' + label);
      fields.cost = { ...fields.cost, context_over_200k: value };
    } else fields[key] = value;
  }
  return { fields, standard };
}
