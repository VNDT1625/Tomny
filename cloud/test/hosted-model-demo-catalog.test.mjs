import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadHostedModelCatalogForEnvironment} from '../src/hosted-models.mjs';

const demoFixture=JSON.parse(await readFile(new URL('../config/tomny-hosted-models.demo.json',import.meta.url),'utf8'));
const deployCheck=await readFile(new URL('../tools/DEPLOY-CHECK.md',import.meta.url),'utf8');

test('demo catalog is separately marked and contains one synthetic model and rate',async()=>{
  assert.equal(demoFixture.demoOnly,true);
  assert.match(demoFixture.notice,/DEMO ONLY/);
  assert.equal(demoFixture.catalog.models.length,1);
  assert.match(demoFixture.catalog.models[0].name,/DEMO ONLY/);
  assert.equal(demoFixture.catalog.models[0].pricing.priceTOM,0.012345);
  const loaded=await loadHostedModelCatalogForEnvironment({demoMode:true});
  assert.deepEqual(loaded,demoFixture.catalog);
});

test('production mode continues to load the empty production catalog',async()=>{
  const loaded=await loadHostedModelCatalogForEnvironment();
  assert.deepEqual(loaded.models,[]);
});

test('demo runbook pins D1-D4 and defers every live action to 08/12/2026',()=>{
  for(const marker of ['D1 — public Cloud origin','10:00','D2 — real TOM deduction','14:00','D3 — task while Desktop is off','16:00','D4 — end-to-end rehearsal','18:00'])
    assert.ok(deployCheck.includes(marker),'missing demo milestone: '+marker);
  assert.match(deployCheck,/No seed, deployment, public-origin probe, real TOM charge/);
});
