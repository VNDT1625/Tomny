import {createHash} from 'node:crypto';

const MICRO_TOM=1_000_000;
const toTOM=minor=>Number(minor)/MICRO_TOM;
const fail=code=>Object.assign(Error(code),{code,status:503});
const digest=(owner,key)=>createHash('sha256').update(owner+'\0'+key).digest('hex');

export function createSqlHostedModelLedger({db,transaction}){
  if(!db?.query||typeof transaction!=='function')throw new TypeError('Hosted model ledger requires database and transaction');
  const find=async(c,owner,key)=>{
    const q=await c.query('SELECT * FROM hub_hosted_model_invocations WHERE owner_id=$1 AND idempotency_key=$2 FOR UPDATE',[owner,key]);
    return q.rows[0]??null;
  };
  const account=async(c,owner)=>{
    const q=await c.query('SELECT available_minor,reserved_minor,updated_at FROM hub_credit_accounts WHERE owner_id=$1 FOR UPDATE',[owner]);
    return q.rows[0]??null;
  };
  const priorResult=(row,hash,modelId)=>{
    if(row.request_hash!==hash||row.model_id!==modelId)return {type:'conflict'};
    if(row.state==='reserved')return {type:'in_progress'};
    return {type:'replay',status:Number(row.response_status),body:row.response_json};
  };
  return {
    async readBalance(owner){
      const q=await db.query('SELECT available_minor,updated_at FROM hub_credit_accounts WHERE owner_id=$1',[owner]);
      if(!q.rowCount)return null;
      const minor=Number(q.rows[0].available_minor),updatedAt=q.rows[0].updated_at;
      if(!Number.isSafeInteger(minor)||minor<0||!updatedAt||!Number.isFinite(Date.parse(updatedAt)))throw fail('LEDGER_UNAVAILABLE');
      return {balanceTOM:toTOM(minor),updatedAt:new Date(updatedAt).toISOString()};
    },
    async reserve({owner,key,requestHash,modelId,reserveMinor}){
      return transaction(async c=>{
        const first=await find(c,owner,key);
        if(first)return priorResult(first,requestHash,modelId);
        const row=await account(c,owner);
        if(!row)return {type:'insufficient',balanceMinor:0};
        // The account lock serializes all hosted debits for one owner. Recheck
        // the idempotency row after waiting for it to prevent a duplicate call.
        const second=await find(c,owner,key);
        if(second)return priorResult(second,requestHash,modelId);
        const available=Number(row.available_minor),reserved=Number(row.reserved_minor);
        if(!Number.isSafeInteger(available)||available<0||!Number.isSafeInteger(reserved)||reserved<0)throw fail('LEDGER_UNAVAILABLE');
        if(available<reserveMinor){
          const body={ok:false,error:'TOM_INSUFFICIENT_BALANCE',balanceTOM:toTOM(available),estimatedPriceTOM:toTOM(reserveMinor)};
          await c.query("INSERT INTO hub_hosted_model_invocations(owner_id,idempotency_key,request_hash,model_id,state,reserved_minor,charged_minor,response_status,response_json) VALUES($1,$2,$3,$4,'failed',0,0,402,$5::jsonb)",[owner,key,requestHash,modelId,JSON.stringify(body)]);
          return {type:'response',status:402,body};
        }
        const changed=await c.query('UPDATE hub_credit_accounts SET available_minor=available_minor-$2,reserved_minor=reserved_minor+$2 WHERE owner_id=$1 AND available_minor >= $2 RETURNING owner_id',[owner,reserveMinor]);
        if(!changed.rowCount)throw fail('LEDGER_UNAVAILABLE');
        await c.query("INSERT INTO hub_hosted_model_invocations(owner_id,idempotency_key,request_hash,model_id,state,reserved_minor) VALUES($1,$2,$3,$4,'reserved',$5)",[owner,key,requestHash,modelId,reserveMinor]);
        const ref=digest(owner,key);
        await c.query("INSERT INTO hub_credit_events(event_id,owner_id,kind,amount_minor,reference_id) VALUES($1,$2,'reserve',$3,$4)",['hosted-reserve:'+ref,owner,reserveMinor,ref]);
        return {type:'reserved',reserveMinor};
      });
    },
    async settle({owner,key,chargedMinor,makeBody}){
      return transaction(async c=>{
        const inv=await find(c,owner,key);
        if(!inv)throw fail('LEDGER_UNAVAILABLE');
        if(inv.state!=='reserved')return {status:Number(inv.response_status),body:inv.response_json};
        const row=await account(c,owner);
        if(!row)throw fail('LEDGER_UNAVAILABLE');
        const held=Number(inv.reserved_minor);
        if(!Number.isSafeInteger(held)||held<0||!Number.isSafeInteger(chargedMinor)||chargedMinor<0||chargedMinor>held)throw fail('LEDGER_UNAVAILABLE');
        const changed=await c.query('UPDATE hub_credit_accounts SET reserved_minor=reserved_minor-$2,available_minor=available_minor+$2-$3 WHERE owner_id=$1 AND reserved_minor >= $2 RETURNING available_minor',[owner,held,chargedMinor]);
        if(!changed.rowCount)throw fail('LEDGER_UNAVAILABLE');
        const balanceMinor=Number(changed.rows[0].available_minor);
        if(!Number.isSafeInteger(balanceMinor)||balanceMinor<0)throw fail('LEDGER_UNAVAILABLE');
        const body=makeBody({reserveMinor:held,chargedMinor,refundedMinor:held-chargedMinor,balanceMinor});
        await c.query("UPDATE hub_hosted_model_invocations SET state='completed',charged_minor=$3,response_status=200,response_json=$4::jsonb WHERE owner_id=$1 AND idempotency_key=$2 AND state='reserved'",[owner,key,chargedMinor,JSON.stringify(body)]);
        const ref=digest(owner,key);
        await c.query("INSERT INTO hub_credit_events(event_id,owner_id,kind,amount_minor,reference_id) VALUES($1,$2,'settle',$3,$4)",['hosted-settle:'+ref,owner,chargedMinor,ref]);
        return {status:200,body};
      });
    },
    async release({owner,key,status,body}){
      return transaction(async c=>{
        const inv=await find(c,owner,key);
        if(!inv)throw fail('LEDGER_UNAVAILABLE');
        if(inv.state!=='reserved')return {status:Number(inv.response_status),body:inv.response_json};
        const row=await account(c,owner);
        if(!row)throw fail('LEDGER_UNAVAILABLE');
        const held=Number(inv.reserved_minor);
        if(!Number.isSafeInteger(held)||held<0)throw fail('LEDGER_UNAVAILABLE');
        const changed=await c.query('UPDATE hub_credit_accounts SET reserved_minor=reserved_minor-$2,available_minor=available_minor+$2 WHERE owner_id=$1 AND reserved_minor >= $2 RETURNING owner_id',[owner,held]);
        if(!changed.rowCount)throw fail('LEDGER_UNAVAILABLE');
        await c.query("UPDATE hub_hosted_model_invocations SET state='failed',charged_minor=0,response_status=$3,response_json=$4::jsonb WHERE owner_id=$1 AND idempotency_key=$2 AND state='reserved'",[owner,key,status,JSON.stringify(body)]);
        const ref=digest(owner,key);
        await c.query("INSERT INTO hub_credit_events(event_id,owner_id,kind,amount_minor,reference_id) VALUES($1,$2,'settle',0,$3)",['hosted-settle:'+ref,owner,ref]);
        return {status,body};
      });
    }
  };
}
