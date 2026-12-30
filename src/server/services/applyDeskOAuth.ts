import { getCloudflareContext } from "@opennextjs/cloudflare";
import { sha256Hex } from "@/lib/sha256";
import { APPLICATION_WORKER_ROLES, requireCurrentUser } from "@/lib/auth";
import { deskEnabled } from "./applyDesk";

const scope = "apply-desk:read";
const callbacks = new Map([
  ["chatgpt", "https://chatgpt.com/connector_platform_oauth_redirect"],
  ["claude", "https://claude.ai/api/mcp/auth_callback"],
]);
const headers = {
  "Cache-Control":"private, no-store", "Referrer-Policy":"same-origin",
  "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'; base-uri 'none'; style-src 'unsafe-inline'",
  "X-Frame-Options":"DENY", "X-Content-Type-Options":"nosniff",
};
const json = (body:unknown,status=200) => Response.json(body,{status,headers});
const invalid = (error="invalid_request",status=400) => json({error},status);
const nonce = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
type Store = {prepare(sql:string):{bind(...v:(string|number)[]):{
  first():Promise<{actor:string}|null>; run():Promise<unknown>;
}}};

export function localDeskIssuer() {
  if (!deskEnabled() || process.env.APPLY_DESK_AUTH !== "staff") return;
  const origin = process.env.APPLY_DESK_ORIGIN;
  if (!origin || !/^https:\/\/[a-z0-9.-]+$/.test(origin) || new URL(origin).origin !== origin) return;
  const db = (getCloudflareContext().env as {APPLY_DESK_GRANTS?:Store}).APPLY_DESK_GRANTS;
  if (db) return {origin,issuer:origin,resource:origin+"/api/mcp/apply-desk",db};
}
type Config = NonNullable<ReturnType<typeof localDeskIssuer>>;

export async function staffTokenActor(token:string,cfg:Config) {
  if (!/^desk_[A-Za-z0-9_-]{43}$/.test(token)) return;
  const row = await cfg.db.prepare(`SELECT actor FROM desk_grant WHERE digest=? AND resource=?
    AND challenge IS NULL AND expires>unixepoch()`).bind(await sha256Hex(token),cfg.resource).first();
  return row?.actor;
}

function authorizeParams(p:URLSearchParams,cfg:Config) {
  const client=p.get("client_id") ?? "";
  const uri=callbacks.get(client);
  const challenge=p.get("code_challenge") ?? "";
  const state=p.get("state") ?? "";
  if (!uri || uri!==p.get("redirect_uri") || p.get("response_type")!=="code" ||
      p.get("code_challenge_method")!=="S256" || !/^[A-Za-z0-9_-]{43}$/.test(challenge) ||
      !state || state.length>2048 || (p.has("scope") && p.get("scope")!==scope) ||
      (p.has("resource") && p.get("resource")!==cfg.resource) ||
      [...p.keys()].some(k=>p.getAll(k).length!==1)) return;
  return {client,uri,challenge,state};
}

async function consent(req:Request,cfg:Config) {
  const params = authorizeParams(new URL(req.url).searchParams,cfg);
  if (!params) return invalid();
  const {context,response} = await requireCurrentUser(APPLICATION_WORKER_ROLES);
  if (response) return response;
  const {client,uri,challenge,state}=params;
  const name=client==="chatgpt" ? "ChatGPT" : "Claude";
  if (req.method==="GET") return new Response(`<!doctype html><html lang="en">
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Connect ${name} · TalentOS</title>
    <style>body{font:17px/1.55 system-ui;color:#173644;max-width:34rem;margin:12vh auto;padding:1rem}
    button{padding:.8em 1.2em;border:0;border-radius:.6em;font:inherit;cursor:pointer}
    button:first-child{background:#08685e;color:white}strong{color:#08685e}</style>
    <strong>TalentOS · Apply Desk</strong><h1>Connect ${name}?</h1>
    <p>For one hour, ${name} can read your authorized application queue, employer details, blockers and masked account status. It can show you a preparation preview.</p>
    <p>Starting a worker requires separate confirmation in TalentOS. Only a person can submit. Approve only if you just started this connection in ${name}.</p>
    <form method="post"><button name="choice" value="allow">Allow read access</button>
    <button name="choice" value="deny">Cancel</button></form></html>`,
    {headers:{...headers,"Content-Type":"text/html; charset=utf-8"}});
  if (req.headers.get("origin")!==cfg.origin) return invalid("access_denied",403);
  const body=await form(req);
  if (!body || !["allow","deny"].includes(body.get("choice") ?? "")) return invalid();
  const redirect=new URL(uri);
  redirect.searchParams.set("state",state);
  redirect.searchParams.set("iss",cfg.issuer);
  if (body.get("choice")==="allow") {
    const code=nonce();
    await cfg.db.prepare("DELETE FROM desk_grant WHERE expires<=?").bind(Math.floor(Date.now()/1000)).run();
    await cfg.db.prepare("INSERT INTO desk_grant(digest,actor,resource,client,challenge,expires) VALUES(?,?,?,?,?,unixepoch()+90)")
      .bind(await sha256Hex(code),context.user.id,cfg.resource,client,challenge).run();
    redirect.searchParams.set("code",code);
  } else redirect.searchParams.set("error","access_denied");
  return new Response(null,{status:303,headers:{...headers,Location:redirect.href}});
}

async function boundedBody(req:Request) {
  const reader = req.body?.getReader();
  if (!reader) return "";
  const bytes = new Uint8Array(16384);
  let n = 0;
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      if (n+value.byteLength > bytes.length) { await reader.cancel(); return ""; }
      bytes.set(value,n);
      n+=value.byteLength;
    }
    return new TextDecoder().decode(bytes.subarray(0,n));
  } finally { reader.releaseLock(); }
}

async function form(req:Request) {
  if (req.headers.get("content-type")?.split(";")[0]!=="application/x-www-form-urlencoded") return;
  const p=new URLSearchParams(await boundedBody(req));
  if (![...p.keys()].some(k=>p.getAll(k).length!==1)) return p;
}

async function exchange(req:Request,cfg:Config) {
  const p=await form(req);
  if (!p || p.get("grant_type")!=="authorization_code" || (p.has("resource") && p.get("resource")!==cfg.resource)) return invalid();
  const client=p.get("client_id") ?? "", code=p.get("code") ?? "", verifier=p.get("code_verifier") ?? "";
  if (!callbacks.has(client) || callbacks.get(client)!==p.get("redirect_uri") ||
      !/^[A-Za-z0-9_-]{43}$/.test(code) || !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return invalid("invalid_grant");
  const challenge=Buffer.from(await sha256Hex(verifier),"hex").toString("base64url");
  const access="desk_"+nonce();
  // Compare and replace atomically. A racing redemption can never find the old digest.
  const grant=await cfg.db.prepare(`UPDATE desk_grant SET digest=?,challenge=NULL,expires=unixepoch()+3600
    WHERE digest=? AND challenge=? AND client=? AND resource=? AND expires>unixepoch() RETURNING actor`)
    .bind(await sha256Hex(access),await sha256Hex(code),challenge,client,cfg.resource).first();
  if (!grant) return invalid("invalid_grant");
  return json({token_type:"Bearer",access_token:access,expires_in:3600,scope});
}

export async function deskOAuth(req:Request,operation:"metadata"|"register"|"authorize"|"token"|"revoke") {
  try {
    const cfg=localDeskIssuer();
    // The deployment checks the incoming URL before OpenNext rewrites it.
    // Consent still requires the exact browser Origin and the signed staff session.
    if (!cfg) return invalid("unavailable",404);
    if (req.url.length>8192 || Number(req.headers.get("content-length"))>16384) return invalid();
    const base=cfg.origin+"/api/mcp/apply-desk";
    switch(operation) {
      case "metadata": return json({issuer:cfg.issuer,authorization_endpoint:cfg.origin+"/ai-apply-queue/desk/connect",
        token_endpoint:base+"/token",registration_endpoint:base+"/register",revocation_endpoint:base+"/revoke",
        grant_types_supported:["authorization_code"],response_types_supported:["code"],
        token_endpoint_auth_methods_supported:["none"],code_challenge_methods_supported:["S256"],
        scopes_supported:[scope],authorization_response_iss_parameter_supported:true});
      case "register": {
        // Registration is stateless for the two fixed public clients. Never reflect a caller's name or URL.
        let data;
        try { data=JSON.parse(await boundedBody(req)); } catch { return invalid("invalid_client_metadata"); }
        if (!Array.isArray(data?.redirect_uris) || data.redirect_uris.length!==1 ||
            (data.token_endpoint_auth_method && data.token_endpoint_auth_method!=="none")) return invalid("invalid_client_metadata");
        const client=[...callbacks].find(([,uri])=>uri===data.redirect_uris[0]);
        if (!client) return invalid("invalid_redirect_uri");
        return json({client_id:client[0],redirect_uris:[client[1]],token_endpoint_auth_method:"none",
          scope,grant_types:["authorization_code"],response_types:["code"]},201);
      }
      case "authorize": return await consent(req,cfg);
      case "token": return await exchange(req,cfg);
      case "revoke": {
        const token=(await form(req))?.get("token");
        if (!token) return invalid();
        await cfg.db.prepare("DELETE FROM desk_grant WHERE digest=? AND challenge IS NULL AND resource=?")
          .bind(await sha256Hex(token),cfg.resource).run();
        return new Response(null,{headers});
      }
    }
  } catch { return invalid("temporarily_unavailable",503); }
}
