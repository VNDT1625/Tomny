import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const schema = JSON.parse(await read('../contracts/tomny-hosted-models-v1.schema.json'));
const contract = await read('../contracts/tomny-hosted-models-v1.md');
const catalog = JSON.parse(await read('./fixtures/tomny-hosted/catalog.json'));
const balance = JSON.parse(await read('./fixtures/tomny-hosted/balance.json'));
const success = JSON.parse(await read('./fixtures/tomny-hosted/invoke-success.json'));
const errors = JSON.parse(await read('./fixtures/tomny-hosted/errors.json'));
const productionConfig = JSON.parse(await read('../config/tomny-hosted-models.json'));

test('Tomny-hosted catalog fixture follows the frozen v1 fields and version', () => {
  assert.equal(catalog.version, 1);
  assert.equal(catalog.currency, 'TOM');
  assert.equal(catalog.pricingUnit, 'TOM/1K_TOTAL_TOKENS');
  assert.equal(catalog.rounding, 'CEIL_TO_0.000001_TOM');
  assert.deepEqual(Object.keys(catalog).sort(), ['currency', 'models', 'pricingUnit', 'rounding', 'version']);
  assert.equal(catalog.models.length, 2);
  for (const model of catalog.models) {
    assert.match(model.id, /^tomny-hosted-[a-z0-9-]+$/);
    assert.equal(typeof model.name, 'string');
    assert.deepEqual(Object.keys(model.capabilities).sort(), ['thinking', 'tools', 'vision']);
    for (const value of Object.values(model.capabilities)) assert.equal(typeof value, 'boolean');
    assert.equal(model.pricing.unit, catalog.pricingUnit);
    assert.equal(Number.isFinite(model.pricing.priceTOM), true);
    assert.ok(model.pricing.priceTOM > 0);
  }
});

test('balance and successful invocation fixtures use TOM and the same pricing unit', () => {
  assert.equal(balance.currency, 'TOM');
  assert.deepEqual(Object.keys(balance).sort(), ['balanceTOM', 'currency', 'updatedAt']);
  assert.equal(Number.isFinite(balance.balanceTOM), true);
  assert.ok(Number.isFinite(Date.parse(balance.updatedAt)));
  assert.equal(success.ok, true);
  assert.deepEqual(Object.keys(success).sort(), ['charge', 'model', 'ok', 'output', 'usage']);
  assert.equal(success.charge.currency, 'TOM');
  assert.equal(success.charge.unit, catalog.pricingUnit);
  assert.equal(success.usage.totalTokens, success.usage.inputTokens + success.usage.outputTokens);
  assert.ok(success.charge.reservedTOM >= success.charge.chargedTOM);
  const rateMicroTOM = Math.round(catalog.models[0].pricing.priceTOM * 1e6);
  assert.equal(Math.round(success.charge.reservedTOM * 1e6), Math.ceil((120 + 2048) * rateMicroTOM / 1000));
  assert.equal(Math.round(success.charge.chargedTOM * 1e6), Math.ceil(160 * rateMicroTOM / 1000));
  assert.equal(
    Math.round((success.charge.reservedTOM - success.charge.chargedTOM) * 1e6),
    Math.round(success.charge.refundedTOM * 1e6)
  );
});

test('error fixtures expose stable HTTP status and JSON error codes', () => {
  for (const [name, value] of Object.entries(errors)) {
    if (name === 'fixtureOnly') continue;
    assert.equal(value.body.ok, false, name);
    assert.equal(typeof value.body.error, 'string', name);
    assert.ok(value.status >= 400 && value.status < 600, name);
  }
  assert.equal(errors.insufficientBalance.status, 402);
  assert.equal(errors.insufficientBalance.body.error, 'TOM_INSUFFICIENT_BALANCE');
      assert.equal(errors.idempotencyKeyRequired.status, 400);
    const errorTable = contract.split('## Error codes')[1]?.split('Example insufficient-balance response:')[0] ?? '';
  const requiredCodes = [...errorTable.matchAll(/\|\s*\d+\s*\|\s*`([A-Z0-9_]+)`\s*\|/g)].map((match) => match[1]);
  assert.ok(requiredCodes.length > 0, 'contract error table must contain codes');
  const fixtureCodes = new Set(Object.values(errors).filter(value => value && typeof value === 'object' && value.body).map(value => value.body.error));
  for (const code of requiredCodes) assert.ok(fixtureCodes.has(code), `missing error fixture: ${code}`);
});

test('replayed invoke-success fixture matches the v1 success schema shape', () => {
  assert.deepEqual(Object.keys(success).sort(), schema.$defs.invokeResponse.required.slice().sort());
  assert.deepEqual(Object.keys(success.model).sort(), ['id']);
  assert.deepEqual(Object.keys(success.output).sort(), ['content','role']);
  assert.deepEqual(Object.keys(success.usage).sort(), ['inputTokens','outputTokens','totalTokens']);
  assert.deepEqual(Object.keys(success.charge).sort(), ['balanceTOM','chargedTOM','currency','refundedTOM','reservedTOM','unit']);
});

test('production catalog is versioned but contains no invented model or rate', () => {
  assert.equal(productionConfig.version, 1);
  assert.equal(productionConfig.currency, 'TOM');
  assert.equal(productionConfig.pricingUnit, 'TOM/1K_TOTAL_TOKENS');
  assert.deepEqual(productionConfig.models, []);
  assert.equal(schema.$id, 'urn:tomny:hosted-models:v1');
  assert.deepEqual(schema.$defs.catalog.required, ['version', 'currency', 'pricingUnit', 'rounding', 'models']);
  assert.deepEqual(schema.$defs.balance.required, ['balanceTOM', 'currency', 'updatedAt']);
  assert.deepEqual(schema.$defs.invokeRequest.required, ['messages', 'maxOutputTokens']);
  assert.deepEqual(schema.$defs.invokeResponse.required, ['ok', 'model', 'output', 'usage', 'charge']);
});
