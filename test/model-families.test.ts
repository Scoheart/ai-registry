import assert from 'node:assert/strict';
import test from 'node:test';

import { ModelFamily } from '../src/models-dev/family.ts';

test('accepts the upstream Molmo and MechVL model families', () => {
  for (const family of ['molmo', 'mechvl', 'sov-omni-mini']) {
    assert.equal(ModelFamily.safeParse(family).success, true, family);
  }
  assert.equal(ModelFamily.safeParse('unreviewed-family').success, false);
});
