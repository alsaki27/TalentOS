import { queryOne } from "@/server/db/neon";
import { readPrepareJson } from "./browserWorkerPrepareService";
import { deskCheckLink, deskDetail, deskEnabled, DeskError, deskInbox, deskUuid } from "./applyDesk";

import { localDeskIssuer, staffTokenActor } from "./applyDeskOAuth";

const scope = "apply-desk:read";
const path = "/api/mcp/apply-desk";
const headers = {"Cache-Control":"private, no-store", Vary:"Authorization"};
const json = (body:unknown,status=200) => Response.json(body,{status,headers});
const record = (item:unknown):item is Record<string,unknown> => !!item && typeof item==="object" && !Array.isArray(item);

function config() {
  if(!deskEnabled()) return;
  try {
    const env=process.env;
    if(env.APPLY_DESK_AUTH==="staff") return localDeskIssuer();
    const origin=env.APPLY_DESK_ORIGIN || "https://talent.skarion.com";
    const issuer=env.APPLY_DESK_ISSUER!;
    const identity=new URL(issuer);
    const endpoint=new URL(env.APPLY_DESK_INTROSPECTION_URL!);
    const client=env.APPLY_DESK_INTROSPECTION_ID;
    const secret=env.APPLY_DESK_INTROSPECTION_SECRET;
    const subjects:unknown=JSON.parse(env.APPLY_DESK_ACTORS!);
    if(!client || !secret || !record(subjects) || new URL(origin).origin!==origin || !origin.startsWith("https://") ||
       identity.protocol!=="https:" || identity.origin!==endpoint.origin ||
       [identity,endpoint].some(u=>u.username || u.password || u.hash || u.search)) return;
    return {origin,issuer,resource:origin+path,endpoint,client,secret,subjects};
  } catch { return; }
}

export function protectedResource() {
  const cfg=config();
  return cfg ? json({resource:cfg.resource,authorization_servers:[cfg.issuer],scopes_supported:[scope],
    bearer_methods_supported:["header"],resource_name:"TalentOS Apply Desk"}) : json({error:"Unavailable"},404);
}

async function authenticate(request:Request,cfg:NonNullable<ReturnType<typeof config>>) {
  const token=request.headers.get("authorization")?.match(/^Bearer ([-a-z0-9._~+/]+=*)$/i)?.[1];
  if(!token || token.length>8192) return;
  const actor = "db" in cfg ? await staffTokenActor(token,cfg) : await introspect(token,cfg);
  if(typeof actor!=="string" || !deskUuid.test(actor)) return;
  const staff=await queryOne<{user_id:string}>(`SELECT user_id FROM profiles WHERE user_id=$1 AND is_active
    AND role IN ('admin','manager','application_engineer')`,[actor]);
  return staff?.user_id;
}

async function introspect(token:string,cfg:Exclude<NonNullable<ReturnType<typeof config>>,{db:unknown}>) {
  const basic=Buffer.from([cfg.client,cfg.secret].map(s=>new URLSearchParams({v:s}).toString().slice(2)).join(":")).toString("base64");
  const response=await fetch(cfg.endpoint,{method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(5000),
    headers:{Authorization:"Basic "+basic,Accept:"application/json"},body:new URLSearchParams({token,token_type_hint:"access_token"})});
  if(!response.ok) throw new Error();
  const data:unknown=await response.json();
  const now=Date.now()/1000;
  if(!record(data) || data.active!==true || data.iss!==cfg.issuer ||
    !(data.aud===cfg.resource || (Array.isArray(data.aud) && data.aud.includes(cfg.resource))) ||
    typeof data.exp!=="number" || !Number.isFinite(data.exp) || data.exp<=now ||
    (data.nbf!==undefined && (typeof data.nbf!=="number" || data.nbf>now)) ||
    typeof data.scope!=="string" || !data.scope.split(" ").includes(scope) ||
    typeof data.sub!=="string" || !data.sub || !Object.prototype.hasOwnProperty.call(cfg.subjects,data.sub)) return;
  return cfg.subjects[data.sub];
}

const uuid={type:"string",format:"uuid"};
const ticket={application_id:uuid};
function tool(name:string,description:string,properties:Record<string,unknown>=ticket,required=Object.keys(properties)) {
  const securitySchemes=[{type:"oauth2",scopes:[scope]}];
  return {name,description,inputSchema:{type:"object",properties,required,additionalProperties:false},
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:false},
    securitySchemes,_meta:{securitySchemes}};
}
const tools=[
  tool("get_apply_inbox","List authorized AE Queue tickets, including Ready and returned work. Filter by queue and follow next_cursor.",
    {limit:{type:"integer",minimum:1,maximum:25},cursor:uuid,queue:{type:"string",enum:["all","ready","returned"]}},[]),
  tool("explain_apply_ticket","Diagnose the current blocker, ownership, application evidence and worker outcome."),
  tool("check_employer_link","Compare an independently researched public employer posting to this ticket. Does not visit or save it.",
    {...ticket,url:{type:"string",format:"uri",maxLength:2048}}),
  tool("get_account_status","Check the scoped broker operation and access status for this ticket. Never reads secrets or starts resets."),
  tool("preview_preparation","Get a review link for one eligible preparation handoff. Only TalentOS staff can confirm it."),
];

async function call(actor:string,origin:string,params:Record<string,unknown>) {
  const definition=tools.find(t=>t.name===params.name);
  const args=params.arguments===undefined ? {} : params.arguments;
  if(!definition || !record(args) ||
    Object.keys(args).some(k=>!Object.prototype.hasOwnProperty.call(definition.inputSchema.properties,k)) ||
    definition.inputSchema.required.some(k=>!(k in args))) throw new DeskError("Invalid tool or arguments.",400);
  if(definition.name==="get_apply_inbox") {
    if((args.limit!==undefined && typeof args.limit!=="number") || (args.cursor!==undefined && typeof args.cursor!=="string"))
      throw new DeskError("Invalid page.",400);
    if(args.queue!==undefined && typeof args.queue!=="string") throw new DeskError("Invalid queue.",400);
    return deskInbox(actor,args.limit as number|undefined,args.cursor as string|undefined,args.queue);
  }
  const id=args.application_id;
  if(typeof id!=="string" || !deskUuid.test(id)) throw new DeskError("Invalid ticket.",400);
  if(definition.name==="check_employer_link") {
    if(typeof args.url!=="string") throw new DeskError("Invalid posting.",400);
    return deskCheckLink(actor,id,args.url);
  }
  const detail=await deskDetail(actor,id);
  if(definition.name==="get_account_status") return {application_id:id,owner:detail.owner,decision:detail.decision,
    next:detail.next,account:detail.account,change:detail.change};
  if(definition.name==="preview_preparation") return {...detail,
    review_url:detail.can_prepare ? origin+"/ai-apply-queue/desk?applicationId="+id+"&revision="+detail.revision : null};
  const ticket_url=detail.decision==="ae_return" ? origin+"/ai-apply-queue/ae"+(detail.app_number?"?search="+encodeURIComponent("A#"+detail.app_number):"") :
    detail.run_id ? origin+"/ai-apply-queue?run="+detail.run_id :
    origin+"/application-queue?applicationId="+detail.application_id;
  return {...detail,ticket_url};
}

export async function handleDeskMcp(request:Request) {
  const cfg=config();
  if(!cfg) return json({error:"Unavailable"},404);
  const origin=request.headers.get("origin");
  // Native MCP clients may omit Origin. Every caller still needs per-user OAuth.
  if(origin!==null && ![cfg.origin,"https://chatgpt.com","https://claude.ai"].includes(origin))
    return json({error:"Origin rejected"},403);
  let actor;
  try { actor=await authenticate(request,cfg); } catch { return json({error:"Authentication unavailable"},503); }
  if(!actor) return new Response(null,{status:401,headers:{...headers,
    "WWW-Authenticate":`Bearer resource_metadata="${cfg.origin}/.well-known/oauth-protected-resource${path}", scope="${scope}"`}});
  if(request.headers.get("content-type")?.split(";")[0].trim()!=="application/json") return json({error:"Expected JSON"},415);
  let input:unknown;
  try { input=await readPrepareJson(request); } catch { return json({jsonrpc:"2.0",id:null,error:{code:-32700,message:"Invalid JSON"}},400); }
  if(!record(input) || input.jsonrpc!=="2.0" || typeof input.method!=="string" ||
    (input.id!==undefined && typeof input.id!=="string" && !Number.isSafeInteger(input.id)))
    return json({jsonrpc:"2.0",id:null,error:{code:-32600,message:"Invalid request"}},400);
  if(input.id===undefined) return new Response(null,{status:202,headers});
  const envelope={jsonrpc:"2.0",id:input.id};
  const result=(value:unknown)=>json({...envelope,result:value});
  const params=record(input.params)?input.params:{};
  switch(input.method) {
    case "initialize": {
      const versions=["2025-11-25","2025-06-18","2025-03-26"];
      return result({protocolVersion:versions.find(v=>v===params.protocolVersion) ?? versions[0],
        capabilities:{tools:{}},serverInfo:{name:"talentos-apply-desk",version:"0.3.1"}});
    }
    case "ping": return result({});
    case "tools/list": return result({tools});
    case "tools/call": {
      try {
        const data=await call(actor,cfg.origin,params);
        return result({content:[{type:"text",text:JSON.stringify(data)}],structuredContent:data});
      } catch(error) {
        const message=error instanceof DeskError?error.message:"Unable to read this ticket.";
        return result({isError:true,content:[{type:"text",text:message}]});
      }
    }
    default:return json({...envelope,error:{code:-32601,message:"Unknown method"}});
  }
}
