import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';

const MICRO_TOM=1_000_000, UNIT='TOM/1K_TOTAL_TOKENS', ROUNDING='CEIL_TO_0.000001_TOM';
const MODEL_ID=/^[a-z0-9][a-z0-9._-]{0,79}$/;
const IDEMPOTENCY=/^[\x21-\x7e]{8,128}$/;
const fail=(status,code)=>Object.assign(Error(code),{status,code});
const toTOM=minor=>Number(minor)/MICRO_TOM;

export function validateHostedModelCatalog(c){
  if(!c||!Number.isSafeInteger(c.version)||c.version<1||c.currency!=='TOM'||c.pricingUnit!==UNIT||c.rounding!==ROUNDING||!Array.isArray(c.models))throw fail(503,'HOSTED_CATALOG_INVALID');
  const ids=new Set();
  for(const m of c.models){
    if(!m||!MODEL_ID.test(m.id||'')||typeof m.name!=='string'||!m.name.trim()||m.name.length>120||ids.has(m.id)||
      !m.capabilities||!['thinking','vision','tools'].every(k=>typeof m.capabilities[k]==='boolean')||
      Object.keys(m.capabilities).some(k=>!['thinking','vision','tools'].includes(k))||
      m.pricing?.unit!==UNIT||!Number.isFinite(m.pricing.priceTOM)||m.pricing.priceTOM<=0||
      Number(m.pricing.priceTOM.toFixed(6))!==m.pricing.priceTOM)throw fail(503,'HOSTED_CATALOG_INVALID');
    ids.add(m.id);
  }
  return c;
}
export async function loadHostedModelCatalog(path=new URL('../config/tomny-hosted-models.json',import.meta.url)){
  try{return validateHostedModelCatalog(JSON.parse(await readFile(path,'utf8')));}catch{throw fail(503,'HOSTED_CATALOG_INVALID');}
}
export async function loadDemoHostedModelCatalog(path=new URL('../config/tomny-hosted-models.demo.json',import.meta.url)){
  try{
    const wrapper=JSON.parse(await readFile(path,'utf8'));
    if(wrapper?.demoOnly!==true||typeof wrapper.notice!=='string'||!wrapper.notice.includes('DEMO ONLY'))throw Error();
    return validateHostedModelCatalog(wrapper.catalog);
  }catch{throw fail(503,'HOSTED_CATALOG_INVALID');}
}
export async function loadHostedModelCatalogForEnvironment({demoMode=false}={}){
  return demoMode===true?loadDemoHostedModelCatalog():loadHostedModelCatalog();
}
export function hostedPriceMinor(tokens,priceTOM){
  if(!Number.isSafeInteger(tokens)||tokens<0||!Number.isFinite(priceTOM)||priceTOM<=0||Number(priceTOM.toFixed(6))!==priceTOM)throw fail(400,'INVALID_MODEL_REQUEST');
        const fixedPrice=priceTOM.toFixed(6);
  if(!/^\d+\.\d{6}$/.test(fixedPrice))throw fail(400,'INVALID_MODEL_REQUEST');
  const rate=BigInt(fixedPrice.replace('.','')),minor=(BigInt(tokens)*rate+999n)/1000n;
  if(minor>BigInt(Number.MAX_SAFE_INTEGER))throw fail(400,'INVALID_MODEL_REQUEST');
  return Number(minor);
}
export function validateHostedInvokeInput(v){
  if(!v||!Array.isArray(v.messages)||v.messages.length<1||v.messages.length>64||!Number.isSafeInteger(v.maxOutputTokens)||v.maxOutputTokens<1||v.maxOutputTokens>8192||
    Object.keys(v).some(k=>!['messages','maxOutputTokens'].includes(k)))throw fail(400,'INVALID_MODEL_REQUEST');
  const messages=v.messages.map(m=>{
    if(!m||!['system','user','assistant'].includes(m.role)||typeof m.content!=='string'||!m.content.length||m.content.length>100000||
      Object.keys(m).some(k=>!['role','content'].includes(k)))throw fail(400,'INVALID_MODEL_REQUEST');
        return {...m};
  });
  return {messages,maxOutputTokens:v.maxOutputTokens};
}
export function createDisabledHostedProvider(){
  return {
    async estimateInputTokens({messages}){return messages.reduce((n,m)=>n+Buffer.byteLength(m.content,'utf8')+4,0);},
    async invoke(){throw fail(503,'HOSTED_PROVIDER_UNAVAILABLE');}
  };
}
export function createHostedModelRoute({catalog,provider,ledger,authenticate}){
  validateHostedModelCatalog(catalog);
  if(!provider?.estimateInputTokens||!provider?.invoke||!ledger?.readBalance||!ledger?.reserve||!ledger?.settle||!ledger?.release||!authenticate)throw new TypeError('Hosted model route dependencies are incomplete');
  const error=(send,res,status,code,extra={})=>send(res,status,{ok:false,error:code,...extra});
  const matches=(path,method)=>method==='GET'&&(path==='/v1/models/tomny-hosted'||path==='/v1/billing/tom-balance')||
    method==='POST'&&/^\/v1\/models\/tomny-hosted\/[a-z0-9][a-z0-9._-]{0,79}\/invoke$/.test(path);
  return async function hostedModelRoute({path,method,req,res,body,send}){
    if(!matches(path,method))return false;
    let owner;
    try{owner=await authenticate(req);}catch(e){const status=e?.status===401?401:503;return error(send,res,status,status===401?'UNAUTHORIZED':'IDENTITY_UNAVAILABLE');}
    if(method==='GET'&&path==='/v1/models/tomny-hosted'){send(res,200,catalog);return true;}
    if(method==='GET'&&path==='/v1/billing/tom-balance'){
      try{const v=await ledger.readBalance(owner);if(!v)return error(send,res,404,'TOM_ACCOUNT_NOT_FOUND');send(res,200,{balanceTOM:v.balanceTOM,currency:'TOM',updatedAt:v.updatedAt});}
      catch{return error(send,res,503,'LEDGER_UNAVAILABLE');}
      return true;
    }
    const id=path.match(/^\/v1\/models\/tomny-hosted\/([a-z0-9][a-z0-9._-]{0,79})\/invoke$/)?.[1];
    const model=catalog.models.find(m=>m.id===id);
    if(!model)return error(send,res,404,'HOSTED_MODEL_NOT_FOUND');
    const key=req.headers['idempotency-key'];
    if(typeof key!=='string'||!IDEMPOTENCY.test(key))return error(send,res,400,'IDEMPOTENCY_KEY_REQUIRED');
    let input;
    try{input=validateHostedInvokeInput(await body(req,262144));}catch{return error(send,res,400,'INVALID_MODEL_REQUEST');}
        let inputTokens,estimatedTokens;
    try{
      inputTokens=await provider.estimateInputTokens({model,messages:input.messages});
      estimatedTokens=inputTokens+input.maxOutputTokens;
      if(!Number.isSafeInteger(inputTokens)||inputTokens<0||!Number.isSafeInteger(estimatedTokens))throw Error();
    }catch{return error(send,res,503,'HOSTED_PROVIDER_UNAVAILABLE');}
    const reserveMinor=hostedPriceMinor(estimatedTokens,model.pricing.priceTOM);
    const canonical=JSON.stringify({modelId:id,messages:input.messages,maxOutputTokens:input.maxOutputTokens});
    const requestHash=createHash('sha256').update(canonical).digest('hex');
    let reservation;
    try{reservation=await ledger.reserve({owner,key,requestHash,modelId:id,reserveMinor});}
    catch{return error(send,res,503,'LEDGER_UNAVAILABLE');}
    if(reservation.type==='conflict')return error(send,res,409,'IDEMPOTENCY_KEY_REUSED');
    if(reservation.type==='in_progress')return error(send,res,409,'IDEMPOTENCY_IN_PROGRESS');
    if(reservation.type==='replay'||reservation.type==='response'){send(res,reservation.status,reservation.body);return true;}
    if(reservation.type==='insufficient')return error(send,res,402,'TOM_INSUFFICIENT_BALANCE',{balanceTOM:toTOM(reservation.balanceMinor),estimatedPriceTOM:toTOM(reserveMinor)});
    if(reservation.type!=='reserved')return error(send,res,503,'LEDGER_UNAVAILABLE');
    let result;
    try{result=await provider.invoke({model,messages:input.messages,maxOutputTokens:input.maxOutputTokens});}
    catch{
      const failed={ok:false,error:'HOSTED_PROVIDER_UNAVAILABLE'};
      try{const released=await ledger.release({owner,key,status:503,body:failed});send(res,released.status,released.body);}
      catch{error(send,res,503,'LEDGER_UNAVAILABLE');}
      return true;
    }
    const u=result?.usage;
    if(typeof result?.content!=='string'||!u||!Number.isSafeInteger(u.inputTokens)||u.inputTokens<0||
      !Number.isSafeInteger(u.outputTokens)||u.outputTokens<0||u.outputTokens>input.maxOutputTokens){
      const failed={ok:false,error:'PROVIDER_USAGE_INVALID'};
      try{const released=await ledger.release({owner,key,status:502,body:failed});send(res,released.status,released.body);}
      catch{error(send,res,503,'LEDGER_UNAVAILABLE');}
      return true;
    }
        const totalTokens=u.inputTokens+u.outputTokens;
    if(!Number.isSafeInteger(totalTokens)){
      const failed={ok:false,error:'PROVIDER_USAGE_INVALID'};
      try{const released=await ledger.release({owner,key,status:502,body:failed});send(res,released.status,released.body);}
      catch{error(send,res,503,'LEDGER_UNAVAILABLE');}
      return true;
    }
    const chargedMinor=hostedPriceMinor(totalTokens,model.pricing.priceTOM);
    if(chargedMinor>reserveMinor){
      const failed={ok:false,error:'PROVIDER_USAGE_INVALID'};
      try{const released=await ledger.release({owner,key,status:502,body:failed});send(res,released.status,released.body);}
      catch{error(send,res,503,'LEDGER_UNAVAILABLE');}
      return true;
    }
    try{
      const settled=await ledger.settle({owner,key,chargedMinor,makeBody:({reserveMinor:held,chargedMinor:charged,refundedMinor,balanceMinor})=>({
        ok:true,model:{id},output:{role:'assistant',content:result.content},
        usage:{inputTokens:u.inputTokens,outputTokens:u.outputTokens,totalTokens},
        charge:{currency:'TOM',unit:UNIT,reservedTOM:toTOM(held),chargedTOM:toTOM(charged),refundedTOM:toTOM(refundedMinor),balanceTOM:toTOM(balanceMinor)}
      })});
      send(res,settled.status,settled.body);
    }catch{error(send,res,503,'LEDGER_UNAVAILABLE');}
    return true;
  };
}
