import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const dockerfile = await readFile(new URL('../Dockerfile', import.meta.url), 'utf8');
const catalogText = await readFile(new URL('../config/tomny-hosted-models.json', import.meta.url), 'utf8');

test('API image includes the hosted-model catalog loaded during server startup', () => {
  assert.match(dockerfile, /^COPY config \.\/config$/m);
  const catalog = JSON.parse(catalogText);
  assert.equal(catalog.version, 1);
  assert.equal(catalog.currency, 'TOM');
  assert.deepEqual(catalog.models, []);
});
