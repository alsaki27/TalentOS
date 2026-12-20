// Render the real client tab against an in-memory transport. No TalentOS session or external requests.
const {build} = require("esbuild");
const {chromium,expect}=require("@playwright/test");
const assert=require("node:assert/strict");
async function test(){
  const bundle=await build({
    stdin:{contents:`
      import {createRoot} from 'react-dom/client';
      import {Workers} from './src/app/ai-apply-queue/Workers';
      createRoot(document.getElementById('root')).render(<Workers navigation={<nav>Workers</nav>}/>);
    `,loader:"tsx",resolveDir:process.cwd()},
    jsx:"automatic",banner:{js:"var process={env:{}};"},define:{"process.env.NODE_ENV":'"production"'},
    bundle:true,write:false,outdir:"virtual",loader:{".module.css":"local-css"},
    plugins:[{name:"local",setup(b){
      b.onResolve({filter:/^next\/navigation$/},()=>({path:"nav",namespace:"test"}));
      b.onLoad({filter:/.*/,namespace:"test"},()=>({contents:'export const usePathname=()=>"/ai-apply-queue";export const useSearchParams=()=>new URLSearchParams();'}));
    }}]
  });
  const browser=await chromium.launch({executablePath:process.env.TEST_BRAVE_PARALLEL_EXE||undefined,headless:true});
  try{
    const page=await browser.newPage();
    page.setDefaultTimeout(5000);
    const errors=[];
    page.on("pageerror",e=>{errors.push(e.message);console.error(e.message.slice(0,120));});
    page.on("dialog",d=>d.accept());
    let pc={id:"local",label:"Synthetic lab",revision:0,online:true,paused:false,limit:3,capacity:3,colorClient:true,
      profiles:[{id:"example",name:"Sample profile",state:"active",color:null}],tickets:[]};
    let workers=[pc];
    await page.route("**/*",async route=>{
      const req=route.request();
      const url=new URL(req.url());
      if(url.hostname!=="localhost")return route.abort();
      if(url.pathname==="/ai-apply-queue")return route.fulfill({contentType:"text/html",body:'<div id="root"></div>'});
      if(!url.pathname.startsWith("/api/browser-worker/v3/workers"))return route.abort();
      switch(req.method()){
        case "GET":return route.fulfill({json:{workers}});
        case "POST":return route.fulfill({json:{credential:"synthetic"}});
        case "PATCH":{
          const change=req.postDataJSON();
          assert.equal(change.revision,pc.revision);
          if(change.candidateId)Object.assign(pc.profiles[0],{color:change.color,state:change.state});
          else Object.assign(pc,change);
          pc.revision++;
          return route.fulfill({json:{revision:pc.revision}});
        }
        case "DELETE":workers=[];return route.fulfill({json:{revoked:true}});
        default:throw Error("unexpected method");
      }
    });
    await page.goto("http://localhost/ai-apply-queue");
    for(const file of bundle.outputFiles){
      if(file.path.endsWith(".js"))await page.addScriptTag({content:file.text});
      if(file.path.endsWith(".css"))await page.addStyleTag({content:file.text});
    }
    const button=name=>page.getByRole("button",{name,exact:true});
    await button("Create worker").click();
    await page.getByLabel("New worker PC name").fill("Example");
    await button("Create worker key").click();
    await expect(page.getByLabel("New worker key")).toHaveAttribute("type","password");
    await button("Dismiss permanently").click();
    await button("Pause PC").click();await button("Resume PC").click();
    await button("Pause").click();await button("Resume").click();
    await expect(button("Pause")).toBeEnabled();
    await page.getByLabel("Window color for Sample profile").evaluate(el=>{
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,"#bb0000");
      el.dispatchEvent(new Event("input",{bubbles:true}));
    });
    await button("Save color").click();
    await expect(button("Pause")).toBeEnabled();
    await expect(button("Save color")).toBeDisabled();
    assert.equal(pc.profiles[0].color,"#bb0000");
    await button("Remove Sample profile").click();
    await page.locator("summary").click();await button("Add worker").click();
    await expect(button("Pause")).toBeVisible();
    await page.setViewportSize({width:375,height:800});
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await button("Settings").click();
    await page.getByLabel("Max jobs").selectOption("2");
    await button("Save settings").click();
    await expect(button("Settings")).toBeVisible();
    assert.equal(pc.limit,2);
    pc.tickets=[{candidateId:"example",number:101,id:"job",status:"leased"}];
    await button("Refresh").click();
    await expect(page.getByText("Running A#101")).toBeVisible();
    await button("Settings").click();
    await expect(button("Delete registration")).toBeDisabled();
    pc.tickets=[];await button("Refresh").click();
    await button("Delete registration").click();
    await expect(page.getByText("No PCs registered yet.")).toBeVisible();
    assert.deepEqual(errors,[]);
    console.log("Workers tab synthetic browser checks passed");
  } finally{await browser.close();}
}
test().catch(e=>{console.error(e);process.exitCode=1;});
