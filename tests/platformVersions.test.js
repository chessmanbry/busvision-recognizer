import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import project from '../package.json' with { type: 'json' };

test('Android, iOS, the bridge and the CLI install the same Capacitor 9 or newer', () => {
  const expected = project.dependencies['@capacitor/core'];
  assert.ok(Number(expected.split('.')[0]) >= 9);
  for (const platform of ['core', 'ios', 'android', 'cli']) {
    const path = new URL(`../node_modules/@capacitor/${platform}/package.json`, import.meta.url);
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).version, expected, platform);
  }
});
