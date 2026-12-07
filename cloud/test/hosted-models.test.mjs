import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {
  createHostedModelRoute,hostedPriceMinor,loadHostedModelCatalog,validateHostedInvokeInput
} from '../src/hosted-models.mjs';

const catalog=JSON.parse(await readFile(new URL('./fixtures/tomny-hosted/catalog.json',import.meta.url),'utf8'));
const migration=await readFile(new URL('../migrations/023_hosted_model_invocations.sql',import.meta.url),'utf8');
const owner='11111111-1111-1111-1111-111111111111';
const successFixture=JSON.parse(await readFile(new URL('./fixtures/tomny-hosted/invoke-success.json',import.meta.url),'utf8'));
const request={messages:[{role:'user',content:'Summarize this note.'}],maxOutputTokens:2048};
const key='8b90e4b1-2d48-4f7b-8db5-123456789abc';

function memoryLedger({availableMinor=100_000_000,exists=true}={}){
  let available=availableMinor,reserved=0;
  const rows=new Map();
  const id=(o,k)=>o+':'+k;
  return {
    state:()=>({available,reserved,rows}),
    async readBalance(){return exists?{balanceTOM:available/1e6,updatedAt:'2026-12-07T12:00:00.000Z'}:null;},
    async reserve({owner,key,requestHash,modelId,reserveMinor}){
      const k=id(owner,key),old=rows.get(k);
      if(old){
        if(old.requestHash!==requestHash||old.modelId!==modelId)return {type:'conflict'};
        if(old.state==='reserved')return {type:'in_progress'};
        return {type:'replay',status:old.status,body:old.body};
      }
      if(!exists)return {type:'insufficient',balanceMinor:0};
      if(available<reserveMinor){
        const body={ok:false,error:'TOM_INSUFFICIENT_BALANCE',balanceTOM:available/1e6,estimatedPriceTOM:reserveMinor/1e6};
        rows.set(k,{requestHash,modelId,state:'failed',status:402,body,reserveMinor:0});
        return {type:'response',status:402,body};
      }
      available-=reserveMinor;reserved+=reserveMinor;
      rows.set(k,{requestHash,modelId,state:'reserved',reserveMinor});
      return {type:'reserved',reserveMinor};
    },
    async settle({owner,key,chargedMinor,makeBody}){
      const row=rows.get(id(owner,key));
      assert.ok(row);
      if(row.state!=='reserved')return {status:row.status,body:row.body};
      reserved-=row.reserveMinor;available+=row.reserveMinor-chargedMinor;
      const body=makeBody({reserveMinor:row.reserveMinor,chargedMinor,refundedMinor:row.reserveMinor-chargedMinor,balanceMinor:available});
      Object.assign(row,{state:'completed',status:200,body,chargedMinor});
      return {status:200,body};
    },
    async release({owner,key,status,body}){
      const row=rows.get(id(owner,key));
      assert.ok(row);
      if(row.state!=='reserved')return {status:row.status,body:row.body};
      reserved-=row.reserveMinor;available+=row.reserveMinor;
      Object.assign(row,{state:'failed',status,body,chargedMinor:0});
      return {status,body};
    }
  };
}
function harness({ledger=memoryLedger(),provider,auth=true}={}){
  const calls={provider:0};
  const actualProvider=provider??{
    async estimateInputTokens(){return 120;},
    async invoke(){calls.provider++;return {content:'A concise mock summary.',usage:{inputTokens:120,outputTokens:40}};}
  };
  const route=createHostedModelRoute({
    catalog,provider:actualProvider,ledger,
    authenticate:async req=>{if(!auth||!req.headers.authorization)throw Object.assign(Error('no auth'),{status:401});return owner;}
  });
  async function call({path='/v1/models/tomny-hosted',method='GET',headers={'authorization':'Bearer mock'},data=request}={}){
    const res={status:0,body:null};
    const send=(_res,status,body)=>{res.status=status;res.body=body;};
    const handled=await route({path,method,req:{headers},res,body:async()=>data,send});
    return {...res,handled};
  }
  return {call,calls,ledger};
}

test('versioned catalog route returns capability flags and configured price',async()=>{
  const h=harness(),r=await h.call();
  assert.equal(r.status,200);
  assert.equal(r.body.version,1);
  assert.equal(r.body.models[0].capabilities.thinking,false);
  assert.equal(r.body.models[1].capabilities.thinking,true);
  assert.equal(r.body.models[0].pricing.unit,'TOM/1K_TOTAL_TOKENS');
  assert.equal(r.body.models[0].pricing.priceTOM,0.012345);
});

test('missing Bearer returns 401 JSON for all three hosted routes',async()=>{
  const h=harness({auth:false});
  const responses=await Promise.all([
    h.call(),
    h.call({path:'/v1/billing/tom-balance'}),
    h.call({path:'/v1/models/tomny-hosted/tomny-hosted-fast/invoke',method:'POST',headers:{'idempotency-key':key}})
  ]);
  for(const response of responses){
    assert.equal(response.status,401);
    assert.deepEqual(response.body,{ok:false,error:'UNAUTHORIZED'});
  }
});

test('balance route returns available TOM and missing ledger account is a clear 404',async()=>{
  const ok=await harness().call({path:'/v1/billing/tom-balance'});
  assert.equal(ok.status,200);
  assert.deepEqual(ok.body,{balanceTOM:100,currency:'TOM',updatedAt:'2026-12-07T12:00:00.000Z'});
  const missing=await harness({ledger:memoryLedger({exists:false})}).call({path:'/v1/billing/tom-balance'});
  assert.equal(missing.status,404);
  assert.deepEqual(missing.body,{ok:false,error:'TOM_ACCOUNT_NOT_FOUND'});
});

test('price uses total token usage and rounds upward to one microTOM',()=>{
  assert.equal(hostedPriceMinor(2168,0.012345),26764);
  assert.equal(hostedPriceMinor(160,0.012345),1976);
  assert.equal(hostedPriceMinor(1,0.000001),1);
  assert.equal(hostedPriceMinor(1001,0.000001),2);
  assert.throws(()=>hostedPriceMinor(-1,0.012345),{status:400});
});

test('missing Idempotency-Key returns 400 before provider invocation',async()=>{
  const h=harness();
  const r=await h.call({path:'/v1/models/tomny-hosted/tomny-hosted-fast/invoke',method:'POST',headers:{authorization:'Bearer mock'}});
  assert.equal(r.status,400);
  assert.deepEqual(r.body,{ok:false,error:'IDEMPOTENCY_KEY_REQUIRED'});
  assert.equal(h.calls.provider,0);
});

test('insufficient TOM returns 402 with balance and estimate before provider call',async()=>{
  const h=harness({ledger:memoryLedger({availableMinor:1000})});
  const r=await h.call({path:'/v1/models/tomny-hosted/tomny-hosted-fast/invoke',method:'POST',headers:{authorization:'Bearer mock','idempotency-key':key}});
  assert.equal(r.status,402);
  assert.equal(r.body.error,'TOM_INSUFFICIENT_BALANCE');
  assert.equal(r.body.balanceTOM,0.001);
  assert.equal(r.body.estimatedPriceTOM,0.026764);
  assert.equal(h.calls.provider,0);
});

test('successful invoke settles actual usage and refunds unused reservation',async()=>{
  const h=harness();
  const r=await h.call({path:'/v1/models/tomny-hosted/tomny-hosted-fast/invoke',method:'POST',headers:{authorization:'Bearer mock','idempotency-key':key}});
  assert.equal(r.status,200);
  assert.equal(r.body.usage.totalTokens,160);
  assert.equal(r.body.charge.reservedTOM,0.026764);
  assert.equal(r.body.charge.chargedTOM,0.001976);
  assert.equal(r.body.charge.refundedTOM,0.024788);
  assert.equal(r.body.charge.balanceTOM,99.998024);
  assert.deepEqual(h.ledger.state().reserved,0);
  assert.equal(h.ledger.state().available,99_998_024);
});

test('same idempotency key replays stored response without a second provider call or debit',async()=>{
  const h=harness(),args={path:'/v1/models/tomny-hosted/tomny-hosted-fast/invoke',method:'POST',headers:{authorization:'Bearer mock','idempotency-key':key}};
  const first=await h.call(args),available=h.ledger.state().available;
  const second=await h.call(args);
  assert.deepEqual(second,first);
  assert.equal(h.calls.provider,1);
  assert.equal(h.ledger.state().available,available);
});

test('matching idempotency key in progress returns 409 without starting a second provider call',async()=>{
  let markStarted,finishProvider,providerCalls=0;
  const started=new Promise(resolve=>{markStarted=resolve;});
  const h=harness({provider:{
    async estimateInputTokens(){return 120;},
    async invoke(){
      providerCalls++;
      markStarted();
      return new Promise(resolve=>{finishProvider=resolve;});
    }
  }});
  const args={path:'/v1/models/tomny-hosted/tomny-hosted-fast/invoke',method:'POST',headers:{authorization:'Bearer mock','idempotency-key':key}};
  const firstPromise=h.call(args);
  await started;
  const reserved=h.ledger.state();
  const pending=await h.call(args);
  assert.equal(pending.status,409);
  assert.deepEqual(pending.body,{ok:false,error:'IDEMPOTENCY_IN_PROGRESS'});
  assert.equal(providerCalls,1);
  assert.equal(h.ledger.state().available,reserved.available);
  assert.equal(h.ledger.state().reserved,reserved.reserved);
  finishProvider({content:'A concise mock summary.',usage:{inputTokens:120,outputTokens:40}});
  const first=await firstPromise;
  assert.equal(first.status,200);
  assert.equal(h.ledger.state().reserved,0);
});

test('reusing an idempotency key with different input returns 409',async()=>{
  const h=harness(),args={path:'/v1/models/tomny-hosted/tomny-hosted-fast/invoke',method:'POST',headers:{authorization:'Bearer mock','idempotency-key':key}};
  await h.call(args);
  const changed=await h.call({...args,data:{messages:[{role:'user',content:'Different request'}],maxOutputTokens:2048}});
  assert.equal(changed.status,409);
  assert.deepEqual(changed.body,{ok:false,error:'IDEMPOTENCY_KEY_REUSED'});
  assert.equal(h.calls.provider,1);
});

test('provider failure releases the full reservation and is replayable',async()=>{
  const h=harness({provider:{estimateInputTokens:async()=>120,invoke:async()=>{harnessCalls++;throw Error('provider down');}}});
  let harnessCalls=0;
  const args={path:'/v1/models/tomny-hosted/tomny-hosted-fast/invoke',method:'POST',headers:{authorization:'Bearer mock','idempotency-key':key}};
  const first=await h.call(args);
  assert.equal(first.status,503);
  assert.deepEqual(first.body,{ok:false,error:'HOSTED_PROVIDER_UNAVAILABLE'});
  assert.equal(h.ledger.state().reserved,0);
  assert.equal(h.ledger.state().available,100_000_000);
  const second=await h.call(args);
  assert.deepEqual(second,first);
  assert.equal(harnessCalls,1);
});

test('replay returns the exact invoke-success fixture body',async()=>{
  const h=harness({ledger:memoryLedger({availableMinor:42_500_000})});
  const args={path:'/v1/models/tomny-hosted/tomny-hosted-fast/invoke',method:'POST',headers:{authorization:'Bearer mock','idempotency-key':key}};
  const first=await h.call(args);
  const replay=await h.call(args);
  assert.equal(first.status,200);
  assert.equal(replay.status,first.status);
  assert.deepEqual(first.body,successFixture);
  assert.deepEqual(replay.body,successFixture);
  assert.equal(h.calls.provider,1);
});

test('migration adds updatedAt trigger and durable account-scoped idempotency records',()=>{
  assert.match(migration,/ADD COLUMN IF NOT EXISTS updated_at timestamptz/);
  assert.match(migration,/PRIMARY KEY \(owner_id,idempotency_key\)/);
  assert.match(migration,/request_hash char\(64\)/);
  assert.match(migration,/state IN \('reserved','completed','failed'\)/);
  assert.match(migration,/ENABLE ROW LEVEL SECURITY/);
  assert.match(migration,/REVOKE ALL ON hub_hosted_model_invocations FROM PUBLIC/);
});
