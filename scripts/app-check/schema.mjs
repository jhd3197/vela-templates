/* A small JSON Schema reader for the keywords Vela's own schemas use.
 *
 * It exists so an app can be checked with Node alone. It is not a general
 * validator: a keyword it does not know is an error, never something it skips,
 * and tests/test_app_check.py holds it to the same answers as a full one. */

const KNOWN = new Set([
  '$schema', '$id', '$defs', '$ref', 'title', 'description', 'default', 'examples', '$comment',
  'type', 'const', 'enum', 'pattern', 'minLength', 'maxLength', 'minimum', 'maximum',
  'required', 'properties', 'additionalProperties', 'propertyNames', 'minProperties', 'maxProperties',
  'items', 'minItems', 'maxItems', 'uniqueItems', 'oneOf', 'anyOf', 'allOf', 'not', 'if', 'then', 'else',
  'dependentRequired',
]);

const patterns = new Map();
function regex(source) {
  if (!patterns.has(source)) patterns.set(source, new RegExp(source, 'u'));
  return patterns.get(source);
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function typeOf(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value === 'object' ? 'object' : typeof value;
}

function hasType(value, wanted) {
  const actual = typeOf(value);
  return [].concat(wanted).some((name) => name === actual || (name === 'number' && actual === 'integer'));
}

function same(a, b) {
  if (a === b) return true;
  if (typeOf(a) !== typeOf(b) || typeof a !== 'object' || a === null) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((item, index) => same(item, b[index]));
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]));
}

const show = (value) => {
  const text = JSON.stringify(value);
  return text === undefined ? 'nothing' : text.length > 80 ? text.slice(0, 77) + '...' : text;
};

const step = (path, key) => `${path}/${String(key).replaceAll('~', '~0').replaceAll('/', '~1')}`;

/** Every way `value` breaks `schema`, as {path, expected, actual}. */
export function validate(schema, value, root = schema, path = '') {
  if (schema === true || schema === undefined) return [];
  if (schema === false) return [{ path, expected: 'nothing here', actual: show(value) }];
  for (const key of Object.keys(schema))
    if (!KNOWN.has(key)) throw new Error(`Schema keyword ${key} is not supported by this reader.`);

  const errors = [];
  const fail = (expected, actual = show(value), at = path) => errors.push({ path: at, expected, actual });

  if (schema.$ref) {
    if (!schema.$ref.startsWith('#/')) throw new Error(`Schema reference ${schema.$ref} leaves the document.`);
    const target = schema.$ref.slice(2).split('/').reduce((node, key) => node?.[key], root);
    if (!target) throw new Error(`Schema reference ${schema.$ref} does not exist.`);
    errors.push(...validate(target, value, root, path));
  }
  if (schema.type !== undefined && !hasType(value, schema.type)) {
    fail([].concat(schema.type).join(' or '), `${typeOf(value)} ${show(value)}`);
    return errors;
  }
  if ('const' in schema && !same(schema.const, value)) fail(show(schema.const));
  if (schema.enum && !schema.enum.some((item) => same(item, value))) fail(`one of ${schema.enum.map(show).join(', ')}`);

  if (typeof value === 'string') {
    const length = [...value].length;
    if (schema.minLength !== undefined && length < schema.minLength) fail(`at least ${schema.minLength} characters`);
    if (schema.maxLength !== undefined && length > schema.maxLength) fail(`at most ${schema.maxLength} characters`, `${length} characters`);
    if (schema.pattern !== undefined && !regex(schema.pattern).test(value)) fail(`text matching ${schema.pattern}`);
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) fail(`at least ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) fail(`at most ${schema.maximum}`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) fail(`at least ${schema.minItems} items`, `${value.length} items`);
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(`at most ${schema.maxItems} items`, `${value.length} items`);
    if (schema.uniqueItems && value.some((item, index) => value.slice(0, index).some((other) => same(other, item)))) fail('no repeated items');
    if (schema.items !== undefined) value.forEach((item, index) => errors.push(...validate(schema.items, item, root, step(path, index))));
  }
  if (isObject(value)) {
    const keys = Object.keys(value);
    if (schema.minProperties !== undefined && keys.length < schema.minProperties) fail(`at least ${schema.minProperties} fields`, `${keys.length} fields`);
    if (schema.maxProperties !== undefined && keys.length > schema.maxProperties) fail(`at most ${schema.maxProperties} fields`, `${keys.length} fields`);
    for (const key of schema.required || []) if (!Object.hasOwn(value, key)) fail(`the field "${key}"`, 'missing', step(path, key));
    for (const [key, needs] of Object.entries(schema.dependentRequired || {}))
      if (Object.hasOwn(value, key)) for (const other of needs) if (!Object.hasOwn(value, other)) fail(`"${other}" beside "${key}"`, 'missing', step(path, other));
    for (const key of keys) {
      if (schema.propertyNames && validate(schema.propertyNames, key, root).length) fail('an allowed field name', show(key), step(path, key));
      if (Object.hasOwn(schema.properties || {}, key)) errors.push(...validate(schema.properties[key], value[key], root, step(path, key)));
      else if (schema.additionalProperties === false) fail('no such field', `"${key}"`, step(path, key));
      else if (schema.additionalProperties !== undefined) errors.push(...validate(schema.additionalProperties, value[key], root, step(path, key)));
    }
  }
  for (const part of schema.allOf || []) errors.push(...validate(part, value, root, path));
  for (const key of ['oneOf', 'anyOf']) {
    if (!schema[key]) continue;
    const results = schema[key].map((part) => validate(part, value, root, path));
    const passed = results.filter((result) => !result.length).length;
    if (passed === 1 || (key === 'anyOf' && passed)) continue;
    if (passed) { fail('exactly one of the allowed shapes', `${passed} at once`); continue; }
    // Report the shape the author was closest to, by its fixed fields first.
    const near = schema[key].map((part, index) => {
      const fixed = Object.entries(part.properties || {}).filter(([, rule]) => isObject(rule) && 'const' in rule);
      const matched = fixed.length && isObject(value) && fixed.every(([name, rule]) => same(rule.const, value[name]));
      return { index, score: results[index].length - (matched ? 1000 : 0) };
    }).sort((a, b) => a.score - b.score)[0];
    errors.push(...results[near.index]);
  }
  if (schema.not !== undefined && !validate(schema.not, value, root, path).length)
    fail(schema.not.required ? `no ${schema.not.required.map((name) => `"${name}"`).join(' with ')} here` : 'something else');
  if (schema.if !== undefined) {
    const branch = validate(schema.if, value, root, path).length ? schema.else : schema.then;
    errors.push(...validate(branch, value, root, path));
  }
  return errors;
}

/** Why a file an app ships is not a usable JSON Schema, or null. */
export function schemaProblem(schema, path = '') {
  if (typeof schema === 'boolean') return null;
  if (!isObject(schema)) return `${path || 'the top level'} must be an object`;
  const types = new Set(['null', 'boolean', 'object', 'array', 'number', 'string', 'integer']);
  if (schema.type !== undefined && ![].concat(schema.type).every((name) => types.has(name))) return `${path}/type is not a JSON type`;
  if (schema.pattern !== undefined) {
    try { new RegExp(schema.pattern, 'u'); } catch { return `${path}/pattern is not a valid expression`; }
  }
  if (schema.required !== undefined && !(Array.isArray(schema.required) && schema.required.every((name) => typeof name === 'string'))) return `${path}/required must list field names`;
  for (const key of ['minLength', 'maxLength', 'minItems', 'maxItems', 'minProperties', 'maxProperties'])
    if (schema[key] !== undefined && !(Number.isInteger(schema[key]) && schema[key] >= 0)) return `${path}/${key} must be a whole number`;
  for (const key of ['properties', '$defs', 'patternProperties']) {
    if (schema[key] === undefined) continue;
    if (!isObject(schema[key])) return `${path}/${key} must be an object`;
    for (const [name, part] of Object.entries(schema[key])) {
      const problem = schemaProblem(part, `${path}/${key}/${name}`);
      if (problem) return problem;
    }
  }
  for (const key of ['items', 'additionalProperties', 'propertyNames', 'not', 'if', 'then', 'else', 'contains']) {
    const problem = schema[key] === undefined ? null : schemaProblem(schema[key], `${path}/${key}`);
    if (problem) return problem;
  }
  for (const key of ['oneOf', 'anyOf', 'allOf', 'prefixItems']) {
    if (schema[key] === undefined) continue;
    if (!Array.isArray(schema[key]) || !schema[key].length) return `${path}/${key} must be a list`;
    for (const [index, part] of schema[key].entries()) {
      const problem = schemaProblem(part, `${path}/${key}/${index}`);
      if (problem) return problem;
    }
  }
  return null;
}
