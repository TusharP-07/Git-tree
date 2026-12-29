import {test} from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";
import {readFileSync} from "node:fs";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
function load(p,mocks={}) {
 const e={};
 const js=ts.transpileModule(read(p),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 new Function("require","exports",js)(k=>{if(k==="server-only") return {}; assert.ok(k in mocks,k);return mocks[k]},e);
 return e;
}
test("browser session and sign-in JWT never receive the provider credential",async()=>{
 let config;
 load("lib/auth.ts",{"next-auth":{default:c=>{config=c;return {}}},"next-auth/providers/github":{default:()=>({})},"next-auth/jwt":{},"next/headers":{},"./redis":{}});
 const token={sub:"id",name:"name",handle:"opaque",until:Date.now()+60000,accessToken:"secret"};
 assert.deepEqual(config.callbacks.session({session:{expires:"later",accessToken:"secret"},token}),{user:{id:"id",name:"name"},expires:"later"});
 assert.equal((await config.callbacks.jwt({token})).accessToken,undefined);
 assert.equal(await config.callbacks.jwt({token:{sub:"legacy",accessToken:"secret"}}),null);
});
test("graph URLs never reach analytics or cross-origin referrers",async()=>{
 assert.doesNotMatch(read("app/layout.tsx"),/Analytics|vercel\/analytics/);
 const config=load("next.config.ts").default;
 const [headers,api]=await config.headers();
 assert.equal(config.poweredByHeader,false);
 assert.equal(api.source,"/api/:path*");
 assert.ok(api.headers.some(h=>h.key==="Cache-Control" && h.value.includes("no-store")));
 assert.ok(headers.headers.some(h=>h.key==="Content-Security-Policy" && h.value.includes("frame-ancestors 'none'")));
 assert.equal(headers.source,"/:path*");
 assert.ok(headers.headers.some(h=>h.key==="Referrer-Policy"&&h.value==="no-referrer"));
});
test("exclude sensitive files and reject browser tool outputs",()=>{
 const {allowedSource,cleanMessages,redact}=load("lib/aiSafety.ts");
 for(const path of [".env.local","src/secrets.json","id_rsa","dir/key.pem","../file","vendor/pkg.js"])assert.equal(allowedSource(path),false);
 assert.doesNotMatch(redact("password=exampleValue"),/exampleValue/);
 assert.equal(cleanMessages([{role:"user",parts:[{type:"tool-result",text:"bad"}]}]),null);
 assert.equal(cleanMessages([{role:"system",parts:[{type:"text",text:"bad"}]}]),null);
});
test("paid requests fail closed, reserve all scopes and release once",async t=>{
 const crypto=await import("node:crypto"),net=await import("node:net");
 const old=process.env.AUTH_SECRET;
 process.env.AUTH_SECRET="fixture";
 t.after(()=>{if(old===undefined)delete process.env.AUTH_SECRET;else process.env.AUTH_SECRET=old});
 const calls=[];
 const redis={eval:async(...args)=>{calls.push(args);return 0}};
 const quota=r=>load("lib/aiQuota.ts",{"node:crypto":crypto,"node:net":net,"./redis":{redis:r}});
 const req=new Request("https://example.org",{headers:{"x-forwarded-for":"192.0.2.1"}});
 assert.equal((await quota(null).reserveAI(req,"user","chat")).status,503);
 assert.equal((await quota({eval:async()=>{throw Error()}}).reserveAI(req,"user","chat")).status,503);
 assert.equal((await quota({eval:async()=>30}).reserveAI(req,"user","chat")).status,429);
 const {reserveAI,trustedAddress}=quota(redis);
 assert.equal(trustedAddress(req),"shared");
 const release=await reserveAI(req,"user","chat");
 assert.equal(calls[0][1].length,3);
 await release();await release();assert.equal(calls.length,2);
});

test("JSON formatting preserves suggestions and original lines",()=>{
 const {extractRequirements}=load("lib/projectContext.ts");
 const doc={requirements:["Users must sign in","Orders shall expire"]};
 const run=text=>extractRequirements([{path:"spec.json",text}]);
 const compact=run(JSON.stringify(doc)), pretty=run(JSON.stringify(doc,null,2));
 assert.deepEqual(compact.map(x=>x.text),doc.requirements);
 assert.deepEqual(pretty.map(x=>x.text),doc.requirements);
 assert.deepEqual(pretty.map(x=>x.line),[3,4]);
});
test("document worker rejects oversized deflated DOCX and large page counts",async()=>{
 const JSZip=(await import("jszip")).default;
 const source=ts.transpileModule(read("lib/document.worker.ts"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const self={postMessage:msg=>{self.result=msg}};
 new Function("require","exports","self",source)(()=>({default:JSZip}),{},self);
 for(const [body,ok] of [["<w:p/>",true],["a".repeat(4200000),false],["<w:lastRenderedPageBreak/>".repeat(101),false]]){
   const zip=new JSZip();zip.file("word/document.xml",body);
   await self.onmessage({data:{docx:true,buffer:await zip.generateAsync({type:"arraybuffer",compression:"DEFLATE"})}});
   assert.equal(self.result.ok,ok);
 }
});
test("history deletion binds the authenticated owner and rejects cross-site requests",async()=>{
 const calls=[];
 const {DELETE}=load("app/api/chat/history/route.ts",{"@/lib/auth":{auth:async()=>({user:{id:"alice"}})},"@/lib/supabase":{supabase:{from:()=>({delete:()=>({eq:(...args)=>{calls.push(args);return {error:null}}})})}}});
 const req=site=>new Request("https://example.org?user_id=bob",{method:"DELETE",headers:{"sec-fetch-site":site,"x-delete-history":"1"}});
 assert.equal((await DELETE(req("cross-site"))).status,403);
 assert.equal((await DELETE(req("same-origin"))).status,204);
 assert.deepEqual(calls,[["user_id","alice"]]);
});

test("repeat OAuth grants keep one owner while rotating opaque vault handles",async t=>{
 const old=process.env.AUTH_SECRET;
 process.env.AUTH_SECRET="fixture";
 t.after(()=>{if(old===undefined)delete process.env.AUTH_SECRET;else process.env.AUTH_SECRET=old});
 let config;
 const vault=new Map();
 load("lib/auth.ts",{"next-auth":{default:c=>{config=c;return {}}},"next-auth/providers/github":{default:()=>({})},"next-auth/jwt":{encode:async({token})=>{assert.equal(token.sub,"github:42");return "sealed"}},"next/headers":{},"./redis":{redis:{setex:async(k,ttl,v)=>vault.set(k,v)}}});
 const signIn=sub=>config.callbacks.jwt({token:{sub},account:{provider:"github",providerAccountId:"42",access_token:"fixture-token"}});
 const a=await signIn("first"),b=await signIn("second");
 assert.equal(a.sub,b.sub);assert.equal(a.sub,"github:42");
 assert.notEqual(a.handle,b.handle);assert.equal(vault.size,2);
 assert.doesNotMatch(JSON.stringify(a),/fixture-token/);
});

test("PDF preflight enforces a cumulative expansion budget",async()=>{
 const {deflateSync}=await import("node:zlib");
 const source=ts.transpileModule(read("lib/document.worker.ts"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const self={postMessage:msg=>{self.result=msg}};
 new Function("require","exports","self",source)(()=>({}),{},self);
 for(const [length,ok] of [[100,true],[9000000,false]]){
   const stream=Buffer.concat([Buffer.from("<< /Filter /FlateDecode >>\nstream\n"),deflateSync(Buffer.alloc(length)),Buffer.from("\nendstream\n")]);
   const buffer=Uint8Array.from(Buffer.concat([Buffer.from("%PDF-1.5\n"),stream,stream])).buffer;
   await self.onmessage({data:{docx:false,buffer}});
   assert.equal(self.result.ok,ok);
 }
});
