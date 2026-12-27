// A recipe says how to connect something people already run. It installs nothing.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const folder = new URL('../recipes/', import.meta.url);
const recipes = readdirSync(folder).filter((name) => name.endsWith('.json')).map((name) => [name, JSON.parse(readFileSync(new URL(name, folder), 'utf8'))]);
const KNOWN = ['schemaVersion', 'id', 'ownership', 'adapterAppId', 'service', 'prerequisites', 'configuration', 'operations', 'changes', 'removal'];

test('every recipe names its app, what to enter and what the app may ask for', () => {
  assert.ok(recipes.length > 1);
  for (const [name, recipe] of recipes) {
    assert.equal(`${recipe.adapterAppId}.json`, name);
    assert.equal(recipe.id, `connect-existing-${recipe.adapterAppId}`);
    assert.deepEqual([recipe.schemaVersion, recipe.ownership], [1, 'connected'], name);
    assert.deepEqual(Object.keys(recipe).filter((key) => !KNOWN.includes(key)), [], name);
    assert.ok(recipe.operations.length && recipe.prerequisites.length && recipe.removal, name);
    assert.ok(['http', 'ollama', 'mqtt'].includes(recipe.configuration.provider), name);
    if (recipe.service) assert.ok(['simulator', 'service'].includes(recipe.service.verifiedWith) && /^\d{4}-\d\d-\d\d$/.test(recipe.service.read), name);
  }
});

test('no recipe carries a key, a command or somebody’s address', () => {
  for (const [name, recipe] of recipes) {
    const text = JSON.stringify(recipe);
    assert.doesNotMatch(text, /curl |docker |sudo |npm |pip |-----BEGIN/, name);
    if (recipe.configuration.endpointExample) assert.match(recipe.configuration.endpointExample, /^(http|mqtt):\/\/(127\.0\.0\.1|192\.168\.1\.20)(:\d+)?$/, name);
    assert.deepEqual(Object.keys(recipe.configuration.secret || {}).filter((key) => !['label', 'required', 'where'].includes(key)), [], name);
  }
});
