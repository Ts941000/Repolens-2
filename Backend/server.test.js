const test = require("node:test");
const assert = require("node:assert/strict");

test("GitHub session, Gemini Developer API, Chroma isolation and logout", async t => {
    const origin = "http://localhost:5000";
    Object.assign(process.env, {
        APP_URL: origin, SESSION_SECRET: "x".repeat(48), GITHUB_CLIENT_ID: "client",
        GITHUB_CLIENT_SECRET: "secret", GOOGLE_GENAI_USE_VERTEXAI: "true",
        VECTOR_STORE: "chroma", CHROMA_URL: "https://chroma.test", CHROMA_TENANT: "tenant", CHROMA_DATABASE: "db"
    });
    delete process.env.VERCEL;
    const server = require("./server").listen(0);
    t.after(() => server.close());
    const http = fetch;
    let cookie = "", user = 1, collection, stored;
    const call = (path, body, from = origin) => http("http://localhost:" + server.address().port + "/api/" + path, {
        method: body ? "POST" : "GET", redirect: "manual",
        headers: {cookie, origin: from, "Content-Type": "application/json"},
        body: JSON.stringify(body)
    });
    const json = Response.json.bind(Response);
    t.mock.method(global, "fetch", async (url, options) => {
        const u = new URL(url);
        if (u.pathname.includes("/repos/test/empty/git/trees")) return json({}, {status:409});
        if (u.pathname.includes("/repos/test/private")) return json({visibility:"private"});
        if (u.pathname.includes("/repos/test/limited")) return json({}, {status:429});
        if (u.pathname.includes("/repos/test/timeout")) throw new DOMException("sensitive upstream error","TimeoutError");
        if (u.hostname === "github.com") return json({access_token:"token"});
        if (u.pathname === "/user") return json({id:user, login:"example"});
        if (u.pathname.includes("/trees/")) return json({sha:"tree", tree:[{type:"blob",path:"a.js",sha:"file"}]});
        if (u.pathname.includes("/blobs/")) return json({content:"YWJj"});
        if (u.hostname === "api.github.com") return json({id:1,full_name:"test/repo",html_url:"https://github.com/test/repo",visibility:"public",owner:{login:"test"},default_branch:"main"});
        const body = options.body && JSON.parse(options.body);
        if (u.hostname === "generativelanguage.googleapis.com") {
            assert.equal(new Headers(options.headers).get("x-goog-api-key"), process.env.GEMINI_API_KEY);
            if (process.env.GEMINI_API_KEY === "bad") {
                return json({error:{code:400,message:"API key not valid"}},{status:400});
            }
            if (body.requests) return json({embeddings:body.requests.map(() => ({values:Array(768).fill(1)}))});
            return json({candidates:[{content:{parts:[{text:"answer"}]}}]});
        }
        if (u.hostname === "api.groq.com") return json({choices:[{message:{content:"Groq answer"}}]});
        if (u.hostname === "db.test") {
            assert.equal(options.headers.apikey, "sb_secret_dummy");
            if (u.pathname.endsWith("rl_allow")) return json(true);
            if (u.pathname.endsWith("rl_store")) {
                stored = body;
                return new Response(null,{status:204});
            }
            assert.equal(u.pathname, "/rest/v1/rpc/rl_match");
            assert.equal(JSON.parse(body.query_vector).length,768);
            return json(body.uid === stored.uid && body.idx === stored.idx ? stored.items : []);
        }
        assert.equal(u.hostname, "chroma.test");
        if (body?.name) collection = body.name;
        if (!body && !u.pathname.endsWith(collection)) return json({}, {status:404});
        if (body?.ids) stored = body;
        if (body?.query_embeddings) return json({documents:[stored.documents],metadatas:[stored.metadatas],distances:[[0]]});
        return json({id:"cid"});
    });
    async function login() {
        cookie = '';
        const start = await call("auth/github");
        const state = new URL(start.headers.get("location")).searchParams.get("state");
        const cookies = res => res.headers.getSetCookie().map(c => c.split(";")[0]).join("; ");
        cookie = cookies(start);
        assert.equal((await call("auth/github/callback?code=x&state=no")).headers.get("location"), "/?login=failed");
        const result = await call("auth/github/callback?code=x&state=" + state);
        cookie = cookies(result);
        assert.equal((await (await call("auth/me")).json()).id, user);
    }
    const repo = {repoUrl:"https://github.com/test/repo"};
    for (const path of ["repositories","chat"]) assert.equal((await call(path,repo)).status,401);
    await login();
    assert.equal((await call("repositories", repo, "https://other.test")).status,403);
    assert.equal((await call("auth/github")).headers.get("location"),"/");
    for (const repoUrl of [null, {}, "https://github.com/owner/..", "https://github.com.evil/example/repo"]) {
        assert.equal((await call("repositories",{repoUrl})).status,400);
    }
    for (const [name, status] of Object.entries({empty:422,private:403,limited:429,timeout:504})) {
        const result = await call("repositories",{repoUrl:"https://github.com/test/"+name});
        assert.equal(result.status,status);
        assert.doesNotMatch(await result.text(), /sensitive upstream/);
    }
    for (const [body,status] of [["{",400],["x".repeat(140000),413]]) {
        const r = await http("http://localhost:"+server.address().port+"/api/chat", {
            method:"POST", headers:{cookie,origin,"Content-Type":"application/json"},body
        });
        assert.equal(r.status,status);
        assert.ok((await r.json()).message);
    }
    assert.equal((await call("chat",{indexId:"a".repeat(64),question:"?",history:[null]})).status,400);
    assert.equal((await call("unknown")).status,404);
    for (const key of ["bad"]) {
        process.env.GEMINI_API_KEY = key;
        assert.match((await (await call("repositories",repo)).json()).message,/GEMINI_API_KEY/);
    }
    process.env.GEMINI_API_KEY = "working";
    const data = await (await call("repositories",repo)).json();
    assert.ok(data.indexId, JSON.stringify(data));
    assert.equal(data.indexedChunks,undefined);
    const question = {indexId:data.indexId,question:"What?"};
    assert.equal((await (await call("chat",question)).json()).answer,"answer");
    const logout = await call("auth/logout",{});
    assert.match(logout.headers.get("set-cookie"),/expires=Thu, 01 Jan 1970/i);
    cookie = "";
    assert.equal((await call("auth/me")).status,401);
    user++;
    await login();
    assert.equal((await call("chat",question)).status,502);
    Object.assign(process.env, {VECTOR_STORE:"supabase", SUPABASE_URL:"https://db.test", SUPABASE_SECRET_KEY:"sb_secret_dummy"});
    assert.equal((await call("repositories",repo)).status,200);
    assert.equal((await (await call("chat",question)).json()).answer,"answer");
    user++;
    await login();
    assert.equal((await call("chat",question)).status,404);
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    const free = await (await call("repositories",repo)).json();
    assert.notEqual(free.indexId, data.indexId);
    assert.equal(stored.items[0].embedding.length,768);
    const search = {indexId:free.indexId,question:"abc"};
    assert.match((await (await call("chat",search)).json()).answer,/Source search.*[\s\S]*abc/);
    process.env.GROQ_API_KEY = "dummy";
    assert.equal((await (await call("chat",search)).json()).answer,"Groq answer");
});


test("production callback uses the canonical domain when APP_URL is absent", async t => {
    delete process.env.APP_URL;
    Object.assign(process.env, {SUPABASE_URL:"https://db.test", SUPABASE_SECRET_KEY:"dummy", VERCEL_ENV:"production", VERCEL:"1", SESSION_SECRET:"a".repeat(40),
        GITHUB_CLIENT_ID:"test", GITHUB_CLIENT_SECRET:"dummy"});
    const app = require("express")();
    require("./auth")(app);
    const server = app.listen(0);
    t.after(() => server.close());
    const response = await fetch("http://localhost:" + server.address().port + "/api/auth/github", {
        redirect:"manual", headers:{"x-forwarded-proto":"https"}
    });
    assert.equal(response.status,302);
    assert.equal(new URL(response.headers.get("location")).searchParams.get("redirect_uri"),
        "https://repolens-2.vercel.app/api/auth/github/callback");
    assert.match(response.headers.get("set-cookie"), /secure; httponly/i);
});

test("invalid deployment configuration fails closed without leaking credentials", async t => {
    const config = require("./config");
    const invalid = config({SESSION_SECRET:"short", SUPABASE_URL:"http://example.org"});
    assert.ok(invalid.errors.includes("SUPABASE_URL"));
    assert.ok(invalid.errors.includes("GITHUB_CLIENT_SECRET"));
    assert.ok(invalid.errors.some(key => key.startsWith("SESSION_SECRET")));
    delete process.env.SESSION_SECRET;
    const app = require("express")();
    require("./auth")(app);
    const server = app.listen(0);
    t.after(() => server.close());
    const r = await fetch("http://localhost:"+server.address().port+"/api/auth/github");
    assert.equal(r.status,503);
    assert.equal(r.headers.get("cache-control"),"no-store");
    assert.doesNotMatch(await r.text(),/dummy|SESSION_SECRET/);
});

test("unconfigured preview offers a live link without granting access", async t => {
    process.env.VERCEL_ENV = "preview";
    delete process.env.SESSION_SECRET;
    const app = require("express")();
    require("./auth")(app);
    const server = app.listen(0);
    t.after(() => server.close());
    const base = "http://localhost:" + server.address().port + "/api/";
    assert.deepEqual(await (await fetch(base + "auth/me")).json(), {previewOnly:true});
    for (const endpoint of ["chat","repositories"]) {
        assert.equal((await fetch(base + endpoint,{method:"POST"})).status,503);
    }
});

test("plain text answers preserve code and paths", () => {
    const plain = require("./plainAnswer");
    assert.equal(plain("### **Architecture**\n- See **Backend/auth.js** and \x60/api/auth/github\x60"), "Architecture\nSee Backend/auth.js and /api/auth/github");
    assert.equal(plain("| Layer | File |\n|---|---|\n| **UI** | frontend/app.js |"), "Layer — UI. File — frontend/app.js");
    assert.equal(plain("~~~js\nconst x = a ** b;\n~~~"), "const x = a ** b;");
    assert.equal(plain("Source search · raw\n# title"), "Source search · raw\n# title");
});
