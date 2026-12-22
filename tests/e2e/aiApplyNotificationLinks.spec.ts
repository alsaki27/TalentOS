import { expect, test } from "@playwright/test";
import { aiApplyAnswerHref, aiApplyRunHref } from "../../src/lib/aiApplyQueueDisplay";

// Exercise actual Next navigation and focus using a local staff login and synthetic tickets.
test("staff notifications open the specified ticket, question and run on desktop and mobile", async ({ page, baseURL }) => {
  test.skip(!baseURL || !["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname) ||
    !process.env.TEST_ADMIN_EMAIL || !process.env.TEST_ADMIN_PASSWORD, "Requires a local TalentOS staff fixture.");
  test.setTimeout(180_000);
  const login = await page.request.post("/api/signin", {
    data: { email: process.env.TEST_ADMIN_EMAIL, password: process.env.TEST_ADMIN_PASSWORD },
  });
  expect(login.ok()).toBe(true);
  const staff = await login.json();
  const candidate = "a7ee7171-6b97-47f0-b51e-42e45905ffff";
  const application = "f5bf0721-6132-4205-8ff5-314ed5e6c997";
  const run = "31252554-8283-4be6-b139-edc91dd2f377";
  const job = { id: "f0c106d3-5766-43b5-9f16-225122f94a6f", title: "Fixture engineering position", company: "Local test employer" };
  const first = "Can you travel?";
  const second = "How many years of C++ & C# experience?";
  const pending = [first, second];
  const href = (question: string) => aiApplyAnswerHref(candidate, application, question);
  const runHref = aiApplyRunHref(run);
  const notices = [first, second, "Inspect worker problem"].map((title, index) => ({
    id: String(index + 1), type: "warning", title, body: job.title, created_at: "2026-01-01T12:00:00Z",
    read_at: null, link: index === 2 ? runHref : href(title),
  }));
  const ticket = { id: application, app_number: 42, status: "assigned", priority: "normal", ae_stage: "ready_for_application", effective_application_stage: "ready_for_application",
    review_status: "approved", candidates: { id: candidate, name: "Fixture Candidate" }, jobs: job,
    ai_apply: { requestId: run, status: "needs_human", reason: "chrome_connection_required", attempt: 1, missingQuestions: [], workerLabel: "Lab PC" } };
  const exactRequests: string[] = [];
  const approvals: object[] = [];
  const handoffs: object[] = [];
  let current = true;
  const nextRun = "17cb69ca-a2d2-4b34-b64f-d63aa8a04b4a";
  const marked = new Set<string>();
  await page.route("**/api/**", async route => {
    const request = route.request();
    const { pathname, searchParams } = new URL(request.url());
    let result: unknown = [];
    if (pathname === "/api/bootstrap") result = staff;
    if (pathname === "/api/notifications") result = searchParams.has("page")
      ? { notifications: notices, total: notices.length }
      : { queue: { overdue: 0, pendingReview: 0, urgent: 0 }, followUps: { due: 0 } };
    if (pathname.endsWith("/read")) marked.add(pathname.split("/").at(-2)!);
    if (pathname === "/api/application-queue") {
      const target = searchParams.get("applicationId");
      if (target) exactRequests.push(target);
      result = searchParams.has("options") ? [] : { aiApplyEnabled: true,
        items: target === application ? [ticket] : [], total: target === application ? 1 : 0 };
    }
    if (pathname === `/api/ai-apply-queue/runs/${run}`) result = { ...ticket, current, currentRunId: current ? run : nextRun };
    if (pathname === `/api/ai-apply-queue/runs/${run}/handoff`) {
      handoffs.push(request.postDataJSON());
      current = false;
      return route.fulfill({status:409,json:{error:"A newer attempt owns this ticket."}});
    }
    if (pathname === `/api/candidates/${candidate}`) result = {
      ...ticket.candidates, status: "active", resumes: [], applications: [ticket], skills: [],
    };
    if (pathname.endsWith("/account-review")) result = {portal:null,observations:[],reviews:[]};
    if (pathname.endsWith("/application-team")) result = { members: [], options: [], version: "" };
    if (pathname.endsWith("/application-facts")) result = { facts: [], missingQuestions: [] };
    if (pathname.endsWith("/ai-apply-answer")) {
      expect(pathname).toBe(`/api/applications/${application}/ai-apply-answer`);
      if (request.method() === "POST") {
        const body = request.postDataJSON();
        approvals.push(body);
        pending.splice(pending.indexOf(body.question), 1);
        result = { approved: true };
      } else result = { candidateId: candidate, questions: pending };
    }
    if (pathname === "/api/browser-worker/v3/jobs") result = { workers: [], enabled: true };
    await route.fulfill({ json: result });
  });
  await page.goto("/notifications");
  const menu = page.locator("nav");
  await expect(menu.locator('a[href="/application-queue"] + a[href="/ai-apply-queue"]')).toBeVisible();
  await page.setViewportSize({ width: 1024, height: 768 });
  await expect.poll(() => menu.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("link", { name: first, exact: true }).click();
  await expect(page.getByLabel("Pending question")).toHaveValue(first);
  await expect(page.getByLabel("Answer", { exact: true })).toBeFocused();

  // A second alert on the same ticket only changes the fragment.
  await page.getByRole("button", { name: "Notifications", exact: true }).click();
  await page.locator(".notif-panel").getByRole("link").filter({ hasText: second }).click();
  await expect(page.getByLabel("Pending question")).toHaveValue(second);
  await expect(page.getByLabel("Answer", { exact: true })).toBeFocused();
  await page.getByLabel("Answer", { exact: true }).fill("5");
  await page.getByRole("button", { name: "Save and approve" }).click();
  await expect(page.getByText(/Answer learned for this candidate/)).toBeVisible();
  await expect(page.getByRole("status").filter({hasText:"worker queue automatically"})).toBeVisible();
  expect(approvals).toEqual([{ question: second, valueType: "text", answer: "5", applyGlobally: false }]);
  await page.goto("/notifications");
  await page.getByRole("link", { name: second, exact: true }).click();
  await expect(page.getByText(/linked question is no longer awaiting an answer/i)).toBeVisible();
  await expect(page.getByLabel("Answer", { exact: true })).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/notifications");
  await page.getByRole("link", { name: "Inspect worker problem", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: job.title });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("A#42");
  await expect(dialog).toContainText("Lab PC");
  await dialog.getByRole("link", { name: "Check worker setup" }).click();
  await expect(page.locator("details#worker-setup")).toHaveAttribute("open", "");
  await expect(page.locator("details#worker-setup summary")).toBeFocused();
  expect(exactRequests).toContain(application);
  expect([...marked].sort()).toEqual(["1", "2", "3"]);
  await page.getByRole("button", { name: "Open menu" }).click();
  await expect(page.locator('.mob-panel a[href="/application-queue"] + a[href="/ai-apply-queue"]')).toBeVisible();

  ticket.ai_apply.reason = "linkedin_sign_in_required";
  await page.goto(runHref);
  const confirm = dialog.getByRole("button", {name:"Sign-in completed"});
  await confirm.focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("alert")).toContainText("A newer attempt");
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("button", {name:"Refresh current activity"}).click();
  await expect(dialog.getByRole("link", {name:"View current activity"})).toHaveAttribute("href",aiApplyRunHref(nextRun));
  await expect(confirm).toHaveCount(0);
  expect(handoffs).toEqual([{action:"sign_in_completed"}]);
});

test("live manager and grunter popups follow reassignment, claim and shared resolution", async ({browser,baseURL}) => {
  test.skip(!baseURL || !["localhost","127.0.0.1"].includes(new URL(baseURL).hostname) ||
    !process.env.TEST_ADMIN_EMAIL || !process.env.TEST_ADMIN_PASSWORD,"Requires local test staff.");
  test.setTimeout(180_000);
  const app="f5bf0721-6132-4205-8ff5-314ed5e6c997", candidate="a7ee7171-6b97-47f0-b51e-42e45905ffff";
  const link=aiApplyAnswerHref(candidate,app,"Can you travel?");
  let assigned=1, solved=false, claimed=false, offline=false;
  const sessions=await Promise.all([0,1,2].map(async index=>{
    const context=await browser.newContext({baseURL,viewport:index===2?{width:390,height:844}:{width:1280,height:840}});
    const page=await context.newPage();
    await page.request.post("/api/signin",{data:{email:process.env.TEST_ADMIN_EMAIL,password:process.env.TEST_ADMIN_PASSWORD}});
    await page.addInitScript(()=>{
      class LocalSignal extends EventTarget {
        onmessage: ((event:Event)=>void)|null=null;
        signal=()=>{const msg=new MessageEvent("message",{data:"refresh"}); this.onmessage?.(msg);this.dispatchEvent(msg);};
        constructor(){super();window.addEventListener("test-signal",this.signal);}
        close(){window.removeEventListener("test-signal",this.signal);}
      }
      Object.defineProperty(window,"EventSource",{value:LocalSignal});
    });
    const seen=new Set<string>();
    await page.route("**/api/**",async route=>{
      const req=route.request(),{pathname,searchParams}=new URL(req.url());
      const staff={profile:{role:index?"application_engineer":"manager",user_id:"fixture-"+index,display_name:"Alexanderson Staff"}};
      let json:unknown=[];
      if(pathname==="/api/bootstrap")json=staff;
      if(pathname.endsWith("/read"))seen.add(pathname.split("/").at(-2)!);
      if(pathname==="/api/notifications"){
        if (index===2 && offline && searchParams.has("popup")) return route.fulfill({status:503, json:{}});
        const rows=(index===0||index===assigned)?Array.from({length:5},(_,i)=>({
          id:"alert-"+i,title:"Example candidate · A#"+(901-i),body:"Drafter — Can you travel?",
          link:i===0?link:"/application-queue?applicationId="+app,entity_type:"ai_apply_attention:fixture",
          type:solved?"success":"warning",read_at:solved||seen.has("alert-"+i)?"2026-01-01":null,
          claimTicket:index && i===0 && !claimed?app:undefined, created_at:"2026-01-01T01:00:00Z"
        })):[];
        const unread=rows.filter(n=>!n.read_at);
        const result=searchParams.has("unread")?unread:rows;
        const open=rows.filter(n=>n.type==="warning");
        const attentionPage=open.length>4 ? Number(searchParams.get("attentionPage")) : 0;
        json=searchParams.has("page")?{notifications:result,total:result.length,popup:open.slice(0,4),popupCount:open.length,
          attentionPage,olderPopup:attentionPage ? open.slice(4*attentionPage,4*(attentionPage+1)) : [],solved:solved?rows.slice(0,2):[]}:
          {queue:{overdue:1250,pendingReview:17,urgent:3},followUps:{due:0},
           candidateJobReview:{pending:4721},inbox:{pendingApprovals:228}};
      }
      if(pathname==="/api/ae-assist/answer-tickets/"+app+"/claim"){
        expect(req.headers()["x-notification-id"]).toBe("alert-0"); claimed=true; json={applicationId:app};
      }
      if(pathname==="/api/candidates/"+candidate) json={id:candidate,name:"Example candidate",status:"active",applications:[
        {id:app,app_number:901,jobs:{title:"Drafter"}}],resumes:[],skills:[]};
      if(pathname.endsWith("/application-facts"))json={facts:[],missingQuestions:[]};
      if(pathname.endsWith("/application-team"))json={members:[],options:[],version:""};
      if(pathname.endsWith("/ai-apply-answer"))json={candidateId:candidate,questions:["Can you travel?"]};
      await route.fulfill({json});
    });
    await page.goto("/notifications");
    return page;
  }));
  const [manager,former,next]=sessions;
  const popup=(page:typeof manager)=>page.getByRole("complementary",{name:"AI Apply attention"});
  const update=()=>Promise.all(sessions.map(page=>page.evaluate(()=>window.dispatchEvent(new Event("test-signal")))));
  try {
    const launcher=(page:typeof manager)=>popup(page).getByRole("button",{name:/Open AI Apply notifications/});
    const closed=async(page:typeof manager,n:number)=>{
      const button=launcher(page);
      await expect(button).toBeVisible();
      await expect(button).toHaveAccessibleName(n ? new RegExp(n+" open AI Apply") : /No open AI Apply/);
      await expect(popup(page).getByRole("article")).toHaveCount(0);
      const bounds=await button.boundingBox();
      expect(bounds!.width).toBe(56);
      expect(bounds!.height).toBe(56);
      expect(await button.evaluate(el=>getComputedStyle(el).borderRadius)).toBe("50%");
      expect(bounds!.x+28).toBe(page.viewportSize()!.width-52);
      expect(bounds!.y+56).toBe(page.viewportSize()!.height-92);
      const assistant=page.getByRole("button",{name:"Open assistant"});
      await expect(assistant).toBeVisible();
      const chat=await assistant.boundingBox();
      expect(chat!.x).toBe(bounds!.x);
      expect(chat!.y-bounds!.y-bounds!.height).toBe(12);
    };
    await closed(next,0);
    await launcher(next).click();
    await expect(popup(next).getByText("No open AI Apply alerts",{exact:true})).toBeVisible();
    await popup(next).getByRole("button",{name:"Close AI Apply notifications"}).click();
    for(const page of [manager,former]) {
      await closed(page,5);
      await launcher(page).click();
      await expect(popup(page).getByRole("article")).toHaveCount(4);
    }
    await expect(popup(manager).getByRole("link",{name:"Open question"})).toHaveAttribute("href",link);
    await popup(manager).getByRole("link",{name:"Open question"}).click();
    await expect(manager).toHaveURL(url=>url.searchParams.get("aiApplyTicket")===app);
    await closed(manager,5);
    await launcher(manager).click();
    await expect(popup(manager).getByRole("article").first()).toContainText("A#901");
    await expect(popup(manager).getByRole("button",{name:/Mark .*901 as read/})).toHaveCount(0);
    await popup(manager).getByRole("article").filter({hasText:"A#900"}).getByRole("link",{name:"Open job"}).click();
    await expect(manager).toHaveURL(url=>url.searchParams.get("applicationId")===app);
    await closed(manager,5);
    await manager.goto("/notifications");
    await launcher(manager).click();
    await expect(popup(manager).getByRole("button",{name:"Close AI Apply notifications"})).toBeFocused();
    await expect(popup(manager).getByRole("article").nth(1)).toContainText("A#900");
    await expect(popup(manager).getByRole("button",{name:/Mark .*900 as read/})).toHaveCount(0);
    for (const page of [manager,former]) {
      await expect(popup(page).getByRole("article")).toHaveCount(4);
      await popup(page).getByRole("button",{name:"Show older alerts (1)"}).click();
      await expect(popup(page).getByRole("article")).toHaveCount(5);
      await expect(popup(page).getByRole("article").first()).toContainText("A#901");
      await expect(popup(page).getByRole("article").last()).toContainText("A#897");
    }
    await popup(manager).getByRole("button",{name:"Hide older alerts"}).click();
    await expect(popup(manager).getByRole("article")).toHaveCount(4);
    await expect(popup(former)).toContainText("A#901");
    assigned=2;await update();
    await expect(popup(former).getByRole("article")).toHaveCount(0);
    await expect(popup(former).getByText("No open AI Apply alerts",{exact:true})).toBeVisible();
    await expect(former.getByText(/A#901/)).toHaveCount(0);
    await closed(next,5);
    offline=true;await update();
    await expect(launcher(next)).toHaveAccessibleName(/Checking for AI Apply alerts/);
    offline=false;await update();
    await closed(next,5);
    await launcher(next).click();
    await expect(popup(next).getByRole("article")).toHaveCount(4);
    await popup(manager).getByRole("button",{name:"Show older alerts (1)"}).press("Escape");
    await closed(manager,5);
    await launcher(manager).click();
    const bar=manager.getByRole("navigation").first();
    await expect(bar.locator(".nav-badge")).toHaveCount(3);
    for (const width of [1280,1366,1440,1536,1600,1920,1280]) {
      await manager.setViewportSize({width,height:840});
      const signOut=bar.getByRole("button",{name:"Sign out"});
      await expect(signOut).toBeVisible();
      const rect=await signOut.boundingBox();
      expect(rect!.x+rect!.width).toBeLessThanOrEqual(width-12);
      expect(await bar.evaluate(nav=>nav.scrollWidth-nav.clientWidth)).toBeLessThanOrEqual(1);
    }
    for(const page of [manager,next]) {
      expect(await page.locator("nav").first().evaluate(nav=>nav.scrollWidth-nav.clientWidth)).toBeLessThanOrEqual(1);
      const navIcons=page.locator("nav .notif-trigger:visible, nav .nav-burger:visible");
      await expect(navIcons).toHaveCount(page===next ? 2 : 1);
      for (const button of [...await navIcons.all(), ...await popup(page).getByRole("button").all()]) {
        expect(await button.evaluate(btn=>{
          const svg=btn.querySelector("svg");
          if (!svg || btn.textContent?.trim()) return true;
          const rect=btn.getBoundingClientRect(), icon=svg.getBoundingClientRect();
          return icon.width>=15 && icon.height>=15 && Math.abs(rect.x+rect.width/2-icon.x-icon.width/2)<1.5 &&
            Math.abs(rect.y+rect.height/2-icon.y-icon.height/2)<1.5;
        })).toBe(true);
      }
    }
    const bounds=await popup(next).boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x+bounds!.width).toBeLessThanOrEqual(390);
    expect(bounds!.y+bounds!.height).toBeLessThanOrEqual(844);
    await popup(next).getByRole("button",{name:"Show older alerts (1)"}).click();
    await expect(popup(next).getByRole("article").last()).toContainText("A#897");
    await popup(next).getByRole("button",{name:"Claim & answer"}).click();
    await expect(next.getByLabel("Answer",{exact:true})).toBeFocused();
    expect(claimed).toBe(true);
    solved=true;await update();
    for (const page of [manager,next]) {
      const confirmation=popup(page).locator('[aria-label="Resolved AI Apply alerts"]');
      await expect(confirmation).toBeVisible();
      await expect(confirmation.getByText("Solved",{exact:true})).toBeVisible();
      await expect(popup(page).getByRole("article")).toHaveCount(0);
      const aligned=await confirmation.evaluate(box=>{
        const rect=box.getBoundingClientRect(), badge=box.querySelector("span")!.getBoundingClientRect();
        const icon=box.querySelector("svg")!.getBoundingClientRect();
        const circle=box.closest("button")?.getBoundingClientRect();
        if (circle) {
          // The compact status stacks its check above the centered Solved text.
          return Math.abs(circle.left+circle.width/2-icon.left-icon.width/2)<1.5 &&
            Math.abs(circle.left+circle.width/2-badge.left-badge.width/2)<1.5 &&
            Math.abs(circle.top+circle.height/2-badge.top-badge.height/2)<1.5 &&
            icon.bottom < badge.bottom;
        }
        return Math.abs(rect.left+rect.width/2-badge.left-badge.width/2)<1.5 &&
          Math.abs(badge.top+badge.height/2-icon.top-icon.height/2)<1.5;
      });
      expect(aligned).toBe(true);
    }
    await expect(manager.getByRole("main").getByText("Solved",{exact:true})).toHaveCount(5);
    await expect(manager.getByRole("link",{name:/A#901/})).toHaveCount(0);
    await expect(popup(next).getByText("Solved",{exact:true})).toHaveCount(0,{timeout:12000});
    await closed(next,0);
    await manager.getByRole("button",{name:"Notifications",exact:true}).click();
    await expect(manager.getByRole("region",{name:"Solved AI Apply alerts"}).getByText("Solved",{exact:true})).toHaveCount(2);
  }finally{await Promise.all(sessions.map(page=>page.context().close()));}
});
