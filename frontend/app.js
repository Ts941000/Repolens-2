"use strict";
const el = id => document.getElementById(id);
let current, recentKey, historyItems = [];

async function api(path, body) {
    const response = await fetch("/api/" + path, body === undefined ? {} : {
        method: "POST", headers: {"Content-Type": "application/json"},
        body: JSON.stringify(body)
    });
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
        return Array.isArray(items) ? items : [];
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
    if (!user) {
        el("status").textContent = location.search.includes("login=failed")
            ? "Sign-in failed. Please try again." : "Free to use · No private repository access";
        return;
    }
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
    try {
        await api("auth/logout", {});
        location.replace("/");
    } catch { alert("Logout failed. Please retry."); }
};

el("analyze").onsubmit = async event => {
    event.preventDefault();
    const button = el("analyze").querySelector("button");
    if (button.disabled) return;
    const repoUrl = el("url").value.trim().replace(/^github\.com\//i, "https://github.com/");
    button.disabled = true;
    el("progress").textContent = "Reading source files and indexing excerpts…";
    try {
        current = await api("repositories", {repoUrl});
        const {fullName, githubUrl} = current.repository;
        el("repo").textContent = fullName + " ↗";
        el("repo").href = githubUrl;
        el("coverage").textContent = current.documents + " files sampled · " + current.chunks + " excerpts · Answers use this sample only.";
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
    finally { button.disabled = false; }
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
            current.repository.defaultBranch + "/" + path.split("/").map(encodeURIComponent).join("/");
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
    if (!question || input.disabled) return;
    const submit = el("ask").querySelector("button");
    el("suggestions").hidden = true;
    input.disabled = submit.disabled = el("back").disabled = true;
    input.value = "";
    message("user", question);
    const pending = message("assistant", "Checking source files…");
    pending.scrollIntoView({block: "center"});
    try {
        const result = await api("chat", {question, indexId: current.indexId, history: historyItems.slice(-8)});
        answer(result.answer, result.chunks);
        historyItems.push({role:"user", content:question}, {role:"assistant", content:result.answer.slice(0, 6000)});
    } catch (error) {
        answer(error.message, []);
        input.value = question;
    } finally {
        pending.remove();
        input.disabled = submit.disabled = el("back").disabled = false;
        input.focus({preventScroll:true});
        el("messages").lastChild.scrollIntoView({block:"nearest"});
    }
};

window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
start().catch(error => { el("status").textContent = error.message; });
