// node scripts/auth-offline.mjs — Google and D1 stay offline.
import assert from 'node:assert/strict';
import worker from '../worker.mjs';
import {handleApi} from '../backend/api.mjs';
import {generateKeyPairSync,sign,createHash} from 'node:crypto';
const origin='https://upscalevideo.org', route='/api/auth/google/';
const {privateKey,publicKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const jwk={...publicKey.export({format:'jwk'}),kid:'local',alg:'RS256',use:'sig'};
const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
let params,override,signatureError,exchangeError,exchanges=0;
globalThis.fetch=async(url,{body}={})=>{
 if(url==='https://accounts.google.com/.well-known/openid-configuration')return Response.json({issuer:'https://accounts.google.com',jwks_uri:'https://www.googleapis.com/oauth2/v3/certs'});
 if(url==='https://www.googleapis.com/oauth2/v3/certs')return Response.json({keys:[jwk]});
 assert.equal(url,'https://oauth2.googleapis.com/token');
 exchanges++;
 assert.equal(body.get('redirect_uri'),origin+route+'callback');
 assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'),params.get('code_challenge'));
 if(exchangeError)return Response.json({},{status:400});
 const now=Math.floor(Date.now()/1000);
 const claims={iss:'https://accounts.google.com',aud:'local',nonce:params.get('nonce'),sub:'123',email:'a@example.org',email_verified:true,iat:now,exp:now+300,...override};
 const input=encode({alg:'RS256',kid:'local'})+'.'+encode(claims);
 return Response.json({id_token:input+'.'+sign('sha256',Buffer.from(input+(signatureError?'x':'')),privateKey).toString('base64url')});
};
for(const handler of [handleApi,(r,e)=>worker.fetch(r,e,{waitUntil(){}})]){
 let uid,sid;
 const DB={prepare(sql){return {bind(...args){return {
 async first(){assert.match(sql,/google_sub/);assert.equal(args[0],'123');return uid?{id:uid}:null},
 async run(){if(sql.includes('INSERT INTO users')){assert.ok(!uid);uid=args[0]}
 else if(sql.includes('INSERT INTO sessions')){assert.equal(args[1],uid);sid=args[0]}
 else if(sql.includes('DELETE FROM sessions')){assert.equal(args[0],sid);sid=null}
 else throw Error(sql)}
 }}}}};
 const env={SHIPSITE_ENVIRONMENT:'production',NEXT_PUBLIC_SITE_URL:origin,DB,GOOGLE_CLIENT_ID:'local',GOOGLE_CLIENT_SECRET:'offline'};
 const get=(path,cookie='',patch={})=>handler(new Request(origin+route+path,{headers:{cookie}}),{...env,...patch});
 for(const patch of [{GOOGLE_CLIENT_SECRET:''},{GOOGLE_CLIENT_ID:''},{SHIPSITE_ENVIRONMENT:'preview'}])assert.equal((await get('start','',patch)).status,409);
 for(const bad of ['state','nonce','iss','aud','exp','signature','exchange','email_verified','unsafe','valid']){
 const start=await get('start?returnTo='+(bad==='unsafe'?'//example.org/':'/pricing/'));
 params=new URL(start.headers.get('location')).searchParams;
 assert.equal(params.get('scope'),'openid email profile');assert.ok(!params.has('include_granted_scopes'));
 assert.equal(params.get('redirect_uri'),origin+route+'callback');assert.equal(params.get('code_challenge_method'),'S256');
 const cookie=start.headers.get('set-cookie').split(';')[0];
 override={[bad]:bad==='exp'?1:'invalid'};signatureError=bad==='signature';exchangeError=bad==='exchange';
 const before=exchanges;
 const result=await get('callback?code=offline&state='+(bad==='state'?'bad':params.get('state')),cookie);
 assert.equal(exchanges-before,bad==='state'?0:1);
 if(['unsafe','valid'].includes(bad)){
 assert.equal(result.headers.get('location'),origin+(bad==='unsafe'?'/':'/pricing/'));
 assert.ok(sid);const session=result.headers.getSetCookie().find(c=>c.startsWith('uv_session='));assert.match(session,/HttpOnly/);assert.match(session,/Secure/);
 const logout=await handler(new Request(origin+'/api/auth/logout',{method:'POST',headers:{origin,cookie:session.split(';')[0]}}),env);
 assert.equal(logout.status,200);assert.equal(sid,null);
 }else{assert.match(result.headers.get('location'),/oauth_failed/,bad);assert.ok(!sid)}
 }
 console.log('Offline authentication cases passed');
}
