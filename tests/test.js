const {chromium}=require("playwright-core");
const assert=require("node:assert/strict");
Object.assign(process.env,{APP_URL:"http://localhost:5000",SESSION_SECRET:"x".repeat(32),
GITHUB_CLIENT_ID:"mock",GITHUB_CLIENT_SECRET:"mock",SUPABASE_URL:"https://db.test",SUPABASE_SECRET_KEY:"mock"});
const server=require("../Backend/server").listen(0);
(async()=>{
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",headless:true});
try {
for(const width of [320,375,768,1024,1440]){
const p=await browser.newPage({viewport:{width,height:840}});
p.setDefaultTimeout(4000);
let preview=true, logged=false, unavailable=true, analyses=0, questions=0;
const errors=[];
p.on("pageerror",e=>errors.push(String(e)));
await p.route("**/api/**",route=>{
const path=route.request().url().split("/api/")[1];
if(path==="auth/logout") logged=false;
if(preview) return route.fulfill({json:{previewOnly:true}});
if(unavailable) return route.fulfill({status:503,json:{message:"Retry"}})
if(path==="repositories" && ++analyses===1) return route.fulfill({status:422,json:{message:"Empty repository"}});
if(path==="chat" && ++questions===1) return route.fulfill({status:502,json:{message:"Retry chat"}});
return route.fulfill({status:logged||path==="auth/logout"?200:401,json:path==="repositories"?{repository:{githubUrl:"https://github.com/example/test",fullName:"example/test",defaultBranch:"main"},chunks:2,documents:1,indexId:"i"}:path==="chat"?{answer:"Hello",chunks:[{path:"a #1.js"}]}:{login:"sample",id:1}})
});
await p.goto("http://localhost:"+server.address().port);
await p.waitForSelector("#loginButton");
assert.equal(await p.getAttribute("#loginButton","href"),"https://repolens-2.vercel.app/");
assert.equal(await p.isVisible("#retry"),false);
preview=false;
await p.reload();
await p.waitForSelector("#retry");
unavailable=false;
await p.click("#retry");
await p.waitForSelector("#loginButton");
assert.equal(await p.getAttribute("#loginButton","href"),"/api/auth/github");
await p.click("summary");
await p.waitForSelector("details[open] p");
await p.click("summary");
const fit=async()=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
await fit();
logged=true;
await p.reload();
await p.click("#samples button");
await p.click("#analyze button");
await p.waitForSelector("#progress:text('Empty repository')");
await fit();
await p.click("#analyze button");
await p.click("#suggestions button");
await p.waitForSelector("#messages :text('Retry chat')");
assert.ok(await p.inputValue("#question"));
await p.click("#ask button");
await p.waitForSelector("#messages .source");
await fit();
assert.equal(await p.getAttribute("#messages .source","href"),"https://github.com/example/test/blob/main/a%20%231.js");
assert.equal(analyses,2);
assert.equal(questions,2);
await p.click("#back");
await p.click("#recent button");
await fit();
assert.equal(await p.getAttribute("#profile","href"),"https://github.com/sample");
await p.click("#logout");
await p.waitForSelector("#loginButton");
assert.deepEqual(errors,[]);
await p.close();
}
}finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>server.close());

