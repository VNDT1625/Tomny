
import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import pg from 'pg';
import {mintVerifiedCredit} from '../src/credit-authority.mjs';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const runIdPattern=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,100}$/;
const required=(env,name)=>{
  const value=env[name];
  if(typeof value!=='string'||!value.trim())throw new Error('Missing required demo seed input: '+name);
  return value.trim();
};

export async function seedDemoCredit({transaction,envelope,publicKey,ownerId,runId,amountMinor}){
  if(!uuid.test(ownerId||'')||!runIdPattern.test(runId||'')||!Number.isSafeInteger(amountMinor)||amountMinor<1)
    throw new Error('Invalid demo seed identity or amount');
  let claims;
  try{claims=JSON.parse(envelope?.payload||'');}catch{throw new Error('Invalid signed demo grant envelope');}
  const reference='demo-seed:'+runId;
  if(claims?.accountId!==ownerId||claims.eventId!==reference||claims.sourceReference!==reference||
    claims.source!=='promotional'||claims.amountMinor!==amountMinor)
    throw new Error('Signed grant does not match the approved demo seed request');
  return mintVerifiedCredit({transaction,envelope,publicKey});
}

async function main(){
  if(!process.argv.includes('--apply'))throw new Error('Explicit --apply is required');
  const env=process.env;
  if(env.TOMNY_DEMO_SEED_APPROVED!=='YES')throw new Error('TOMNY_DEMO_SEED_APPROVED=YES is required');
  const ownerId=required(env,'TOMNY_DEMO_OWNER_ID');
  const runId=required(env,'TOMNY_DEMO_RUN_ID');
  const amountMinor=Number(required(env,'TOMNY_DEMO_SEED_MINOR'));
  const databaseUrl=required(env,'TOMNY_DEMO_DATABASE_URL');
  const envelopePath=required(env,'TOMNY_DEMO_MINT_ENVELOPE_FILE');
  const publicKeyPath=required(env,'TOMNY_DEMO_MINT_PUBLIC_KEY_FILE');
  const envelope=JSON.parse(await readFile(envelopePath,'utf8'));
    const publicKey=await readFile(publicKeyPath,'utf8');
  const pool=new pg.Pool({connectionString:databaseUrl,max:1,connectionTimeoutMillis:5000,idleTimeoutMillis:5000});
  const transaction=async fn=>{
    const client=await pool.connect();
    try{await client.query('BEGIN');const result=await fn(client);await client.query('COMMIT');return result;}
    catch(error){await client.query('ROLLBACK');throw error;}
    finally{client.release();}
  };
  try{
    const balance=await seedDemoCredit({transaction,envelope,publicKey,ownerId,runId,amountMinor});
    process.stdout.write(JSON.stringify({ok:true,availableMinor:balance.availableMinor,reservedMinor:balance.reservedMinor})+'\n');
  }finally{await pool.end();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  main().catch(()=>{process.stderr.write('Demo seed failed; sensitive details suppressed.\n');process.exitCode=1;});
}
