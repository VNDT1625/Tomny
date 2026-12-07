import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,sign} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {seedDemoCredit} from '../tools/seed-demo-credit.mjs';

const seedScript=fileURLToPath(new URL('../tools/seed-demo-credit.mjs',import.meta.url));

const ownerId='11111111-1111-1111-1111-111111111111';
const runId='2026-12-08-demo';
const amountMinor=2_500_000;

function signedDemoEnvelope(privateKey){
  const now=Date.now();
  const reference='demo-seed:'+runId;
  const payload=JSON.stringify({
    version:1,purpose:'tomny-credit-mint',accountId:ownerId,eventId:reference,
    sourceReference:reference,source:'promotional',amountMinor,
    issuedAt:new Date(now-1000).toISOString(),expiresAt:new Date(now+60_000).toISOString()
  });
  return {payload,signature:sign(null,Buffer.from(payload),privateKey).toString('base64')};
}

function memoryLedger(){
  const accounts=new Map(),events=new Map();
  const client={query:async(sql,values=[])=>{
    if(sql.startsWith('INSERT INTO hub_credit_accounts')){
      const [owner]=values;if(!accounts.has(owner))accounts.set(owner,{owner_id:owner,available_minor:0,reserved_minor:0});
      return {rowCount:1,rows:[]};
    }
    if(sql.startsWith('SELECT owner_id FROM hub_credit_accounts')){
      const row=accounts.get(values[0]);return {rowCount:row?1:0,rows:row?[{owner_id:row.owner_id}]:[]};
    }
    if(sql.startsWith('SELECT * FROM hub_credit_events')){
      const [eventId,reference]=values;
      const rows=[...events.values()].filter(row=>row.event_id===eventId||(row.kind==='grant'&&row.reference_id===reference));
      return {rowCount:rows.length,rows};
    }
    if(sql.startsWith('INSERT INTO hub_credit_events')){
      const [eventId,owner,amount,reference]=values;
      const row={event_id:eventId,owner_id:owner,kind:'grant',amount_minor:amount,reference_id:reference};
      events.set(eventId,row);return {rowCount:1,rows:[]};
    }
    if(sql.startsWith('UPDATE hub_credit_accounts')){
      const [owner,amount]=values;accounts.get(owner).available_minor+=amount;return {rowCount:1,rows:[]};
    }
    if(sql.startsWith('SELECT available_minor,reserved_minor FROM hub_credit_accounts')){
      const row=accounts.get(values[0]);return {rowCount:row?1:0,rows:row?[{available_minor:String(row.available_minor),reserved_minor:String(row.reserved_minor)}]:[]};
    }
    throw new Error('Unexpected SQL in demo seed test: '+sql);
  }};
  return {accounts,events,transaction:fn=>fn(client)};
}

test('demo TOM seed is signed, account-scoped and idempotent across retries',async()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const envelope=signedDemoEnvelope(privateKey);
  const ledger=memoryLedger();
    const args={transaction:ledger.transaction,envelope,publicKey:publicKey.export({type:'spki',format:'pem'}),ownerId,runId,amountMinor};
  const first=await seedDemoCredit(args);
  const replay=await seedDemoCredit(args);
  assert.deepEqual(first,{availableMinor:amountMinor,reservedMinor:0});
  assert.deepEqual(replay,first);
  assert.equal(ledger.accounts.get(ownerId).available_minor,amountMinor);
  assert.equal(ledger.events.size,1);
});

test('seed CLI refuses to run without explicit apply and operator approval',()=>{
  const noApply=spawnSync(process.execPath,[seedScript],{encoding:'utf8',env:{...process.env,TOMNY_DEMO_SEED_APPROVED:'YES'}});
  assert.equal(noApply.status,1);
  assert.match(noApply.stderr,/sensitive details suppressed/);
  const noApproval=spawnSync(process.execPath,[seedScript,'--apply'],{encoding:'utf8',env:{...process.env,TOMNY_DEMO_SEED_APPROVED:''}});
  assert.equal(noApproval.status,1);
  assert.match(noApproval.stderr,/sensitive details suppressed/);
});

test('demo seed rejects a grant for another owner or run before touching the ledger',async()=>{
  const {publicKey,privateKey}=generateKeyPairSync('ed25519');
  const envelope=signedDemoEnvelope(privateKey);
  let touched=false;
  await assert.rejects(seedDemoCredit({transaction:async fn=>{touched=true;return fn({query:async()=>({rowCount:0,rows:[]})});},envelope,publicKey,ownerId:'22222222-2222-2222-2222-222222222222',runId,amountMinor}),/does not match/);
  assert.equal(touched,false);
});
