"use strict";
const el = id => document.getElementById(id);
let current, recentKey, historyItems = [];

async function api(path, body) {
    let response;
    try {
        response = await fetch("/api/" + path, {
            signal: AbortSignal.timeout(path === "repositories" ? 80000 : 65000),
            ...(body === undefined ? {} : {
                method: "POST", headers: {"Content-Type": "application/json"},
                body: JSON.stringify(body)
            })
        });
    } catch (error) {
        throw new Error(error.name === "TimeoutError" ? "Request timed out. Please retry." :
            "Connection lost. Check your network and try again.");
    }
    if (response.status === 401) {
        if (path === "auth/me") return null;
        location.replace("/");
        throw new Error("Session expired.");
    }
    if (response.status === 204) return;
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error(data?.message || "Service unavailable. Please retry.");
    return data;
}

function show(id) {
    for (const section of ["login", "home", "chat"]) el(section).hidden = section !== id;
    window.scrollTo(0, 0);
}

function recent() {
    try {
        const items = JSON.parse(localStorage.getItem(recentKey));
        return Array.isArray(items) ? items.filter(n => typeof n === "string" && /^[\w.-]+\/[\w.-]+$/.test(n)).slice(0,5) : [];
    } catch { return []; }
}

function choices(id, names) {
    el(id).replaceChildren();
    for (const name of names) {
        const button = document.createElement("button");
        button.textContent = name;
        button.onclick = () => {
            el("url").value = "https://github.com/" + name;
            el("url").focus();
        };
        el(id).append(button);
    }
    el("recentTitle").hidden = !recent().length;
}

async function start() {
    const user = await api("auth/me");
    if (user?.previewOnly === true) {
        const link = el("loginButton");
        link.href = "https://repolens-2.vercel.app/";
        link.textContent = "Open live RepoLens →";
        link.hidden = false;
        el("status").textContent = "This is a preview. Sign in and analyze repositories on the live site.";
        return;
    }
    if (!user) {
        el("loginButton").hidden = false;
        el("status").textContent = location.search.includes("login=failed")
            ? "Sign-in failed. Please try again." : "Free to use · No private repository access";
        return;
    }
    if (!user.login || !user.id) throw new Error("Could not verify your session.");
    recentKey = "repolens.recent." + user.id;
    el("profile").href = "https://github.com/" + encodeURIComponent(user.login);
    el("profile").querySelector("span").textContent = "@" + user.login;
    el("profile").setAttribute("aria-label", "Open GitHub profile for " + user.login);
    el("account").hidden = false;
    el("tag").hidden = true;
    choices("samples", ["sindresorhus/slugify", "expressjs/express", "pallets/flask"]);
    choices("recent", recent());
    show("home");
}

el("logout").onclick = async () => {
    const button = el("logout");
    button.disabled = true;
    button.textContent = "Signing out…";
    try {
        await api("auth/logout", {});
        location.replace("/");
    } catch { button.disabled = false; button.textContent = "Retry logout"; }
};

el("analyze").onsubmit = async event => {
    event.preventDefault();
    const button = el("analyze").querySelector("button");
    if (button.disabled) return;
    const repoUrl = el("url").value.trim().replace(/^github\.com\//i, "https://github.com/");
    if (!repoUrl) {
        el("progress").textContent = "Enter a repository URL or choose a project below.";
        return;
    }
    const setBusy = busy => {
        el("home").querySelectorAll("button, input").forEach(control => { control.disabled = busy; });
        button.textContent = busy ? "Analyzing…" : "Analyze →";
    };
    setBusy(true);
    el("progress").textContent = "Reading source files and indexing excerpts…";
    try {
        current = await api("repositories", {repoUrl});
        const {fullName, githubUrl} = current.repository || {};
        if (!fullName || !current.indexId || githubUrl !== "https://github.com/" + fullName) {
            throw new Error("Incomplete repository data. Please retry.");
        }
        el("repo").textContent = fullName + " ↗";
        el("repo").href = githubUrl;
        el("coverage").textContent = current.documents + " files sampled · " + current.chunks + " excerpts · Answers use this sample only." + (current.truncated ? " GitHub returned a partial file list." : "");
        historyItems = [];
        el("messages").replaceChildren();
        answer("What would you like to know about " + fullName + "?", []);
        el("suggestions").hidden = false;
        el("question").value = "";
        const names = [fullName, ...recent().filter(n => n !== fullName)].slice(0, 5);
        try { localStorage.setItem(recentKey, JSON.stringify(names)); } catch {}
        choices("recent", names);
        el("progress").textContent = "";
        show("chat");
        el("question").focus();
    } catch (error) { el("progress").textContent = error.message; }
    finally { setBusy(false); }
};

function message(role, text) {
    const node = document.createElement("div");
    node.className = role;
    node.textContent = text;
    el("messages").append(node);
    return node;
}

function answer(text, chunks) {
    const block = message("assistant", "");
    const icon = document.createElement("img");
    icon.src = "/mark.svg";
    icon.alt = "";
    const p = document.createElement("p");
    p.textContent = text;
    block.append(icon, "RepoLens", p);
    for (const path of new Set(chunks.map(chunk => chunk.path))) {
        const link = document.createElement("a");
        link.className = "source";
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.href = current.repository.githubUrl + "/blob/" +
            current.repository.defaultBranch.split("/").map(encodeURIComponent).join("/") + "/" + path.split("/").map(encodeURIComponent).join("/");
        link.textContent = "↗ " + path;
        block.append(link);
    }
}

el("back").onclick = () => show("home");
for (const button of el("suggestions").children) {
    button.onclick = () => {
        el("question").value = button.textContent;
        el("ask").requestSubmit();
    };
}
el("ask").onsubmit = async event => {
    event.preventDefault();
    const input = el("question");
    const question = input.value.trim();
    if (input.disabled) return;
    if (!question) { input.value = ""; input.reportValidity(); return; }
    const submit = el("ask").querySelector("button");
    el("suggestions").hidden = true;
    input.disabled = submit.disabled = el("back").disabled = true;
    submit.textContent = "Waiting…";
    input.value = "";
    message("user", question);
    const pending = message("assistant", "Checking source files…");
    pending.scrollIntoView({block: "center"});
    try {
        const result = await api("chat", {question, indexId: current.indexId, history: historyItems.slice(-8)});
        if (typeof result.answer !== "string" || !result.answer.trim()) throw new Error("No answer returned. Please retry.");
        answer(result.answer, Array.isArray(result.chunks) ? result.chunks : []);
        historyItems.push({role:"user", content:question}, {role:"assistant", content:result.answer.slice(0, 6000)});
    } catch (error) {
        answer(error.message, []);
        input.value = question;
    } finally {
        pending.remove();
        submit.textContent = "Send ↑";
        input.disabled = submit.disabled = el("back").disabled = false;
        input.focus({preventScroll:true});
        el("messages").lastChild.scrollIntoView({block:"nearest"});
    }
};

window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
start().catch(error => {
    el("status").textContent = error.message;
    el("retry").hidden = false;
});
el("retry").onclick = () => location.reload();
