require("dotenv").config({quiet:true, path: __dirname + "/.env"});
const express = require("express");
const {createHash} = require("node:crypto");
const {groq, excerpts} = require("./free");
const plainAnswer = require("./plainAnswer");
const {gemini} = require("./Gemini");
const {collection, allow} = require("./storage");
const app = express();

app.disable("x-powered-by");
require("./auth")(app);
app.use("/api", express.json({limit:"128kb", inflate:false}));
if (!process.env.VERCEL) app.use(express.static(__dirname + "/../frontend"));

function failure(res, error) {
    const message = /^(Gemini |GEMINI_API_KEY |Chroma |Configure SUPABASE_|Supabase request|Configure CHROMA_|Unable to fetch|GitHub API)/.test(error.message)
        ? error.message : "Repository service unavailable. Check server connections and try again.";
    console.error(message);
    if (error.name === "TimeoutError" || error.name === "AbortError") return res.status(504).json({message:"Service timed out. Try again shortly."});
    if (error.status === 429) return res.status(429).json({message:"Request limit reached. Try again later."});
    return res.status(502).json({success: false, message});
}

async function github(path, headers, signal) {
    const response = await fetch("https://api.github.com/repos/" + path, {
        headers, signal: AbortSignal.any([signal, AbortSignal.timeout(10000)])
    });
    if (response.status === 429 || (response.status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
        throw Object.assign(new Error("GitHub API rate limit reached."), {status:429});
    }
    return response;
}

app.post("/api/repositories", async (req, res) => {
    const { repoUrl } = req.body || {};

    if (typeof repoUrl !== "string" || repoUrl.length > 2048) {
        return res.status(400).json({
            success: false,
            message: "Repository URL is required"
        });
    }

    const match = repoUrl.trim().match(
        /^https?:\/\/github\.com\/([a-zA-Z0-9-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?\/?(?:[?#].*)?$/i
    );

    if (!match || match[1].length > 39 || match[2].length > 100 || /^\.+$/.test(match[2])) {
        return res.status(400).json({
            success: false,
            message: "Please enter a valid GitHub repository URL."
        });
    }

    const owner = match[1];
    const repo = match[2];

    try {
        if (!await allow(req.session.user.id, "index")) return res.status(429).json({message: "Daily limit reached. Try again tomorrow."});
        const githubToken = process.env.GITHUB_TOKEN?.trim();
        const githubHeaders = {
            "Accept": "application/vnd.github+json",
            ...(githubToken && {
                Authorization: `Bearer ${githubToken}`
            })
        };

        const signal = AbortSignal.timeout(35000);
        const base = owner + "/" + repo;
        const githubResponse = await github(base, githubHeaders, signal);
        if (!githubResponse.ok) {
            if (githubResponse.status === 404) {
                return res.status(404).json({
                    success: false,
                    message: "Repository not found or repository is private."
                });
            }
            if (githubResponse.status === 403) {
                return res.status(403).json({
                    success: false,
                    message: "GitHub declined access to this repository."
                });
            }
            throw new Error("GitHub API request failed");
        }

        const repoData = await githubResponse.json();

        if (repoData.private || repoData.visibility !== "public") return res.status(403).json({message: "Only public repositories are supported."});

        if (!Number.isSafeInteger(repoData.id) || !repoData.default_branch || !repoData.full_name || !repoData.owner?.login || repoData.html_url !== "https://github.com/" + repoData.full_name) throw new Error("GitHub API returned incomplete data.");
        const treeResponse = await github(base + "/git/trees/" + encodeURIComponent(repoData.default_branch) + "?recursive=1", githubHeaders, signal);
        if (treeResponse.status === 409) return res.status(422).json({message:"This repository is empty."});
        if (!treeResponse.ok) {
            throw new Error("Unable to fetch repository tree");
        }

        const treeData = await treeResponse.json();
        if (!Array.isArray(treeData.tree) || !treeData.sha) throw new Error("GitHub API returned an incomplete tree.");
        const allFiles = treeData.tree;

        const ignoredFolders = [
            "node_modules/",
            ".git/",
            "dist/",
            "build/",
            ".next/",
            "coverage/"
        ];

        const allowedExtensions = [
            ".js", ".jsx", ".ts", ".tsx",
            ".java", ".py", ".html", ".css", ".json", ".md"
        ];

        const usefulFiles = allFiles.filter(file => {
            if (!file?.sha || typeof file.path !== "string" || file.mode === "120000" || file.type !== "blob" || file.size > 100000 || /(?:lock\.json|\.min\.js)$/i.test(file.path)) return false;
            const path = file.path.toLowerCase();
            if (ignoredFolders.some(folder => ("/" + path).includes("/" + folder))) {
                return false;
            }
            return allowedExtensions.some(ext => path.endsWith(ext));
        });

        const priority = f => /^(readme\.md|package\.json|(?:src\/)?(?:index|app|main|server)\.\w+)$/i.test(f.path) ? 0 : 1;
        const filesToProcess = usefulFiles.sort((a,b) => priority(a)-priority(b)).slice(0, 20);
        // Bound concurrency and retain deterministic chunk ordering on repeated upserts.
        const repositoryChunks = [];
        let documents = 0;
        async function loadFile(file) {
            const response = await github(base + "/git/blobs/" + encodeURIComponent(file.sha), githubHeaders, signal);
            if (!response.ok) throw new Error("Unable to fetch a source file. Retry analysis.");
            const data = await response.json();
            if (typeof data.content !== "string") throw new Error("GitHub API returned incomplete file data.");
            const text = Buffer.from(data.content, "base64").toString("utf8");
            if (text.includes("\0")) return [];
            return [text.slice(0,1500), text.slice(1500,3000)].map(part => part.toWellFormed().trim())
                .filter(Boolean).map(content => ({path:file.path, content}));
        }
        for (let i = 0; i < filesToProcess.length; i += 4) {
            const batch = await Promise.all(filesToProcess.slice(i, i+4).map(loadFile));
            for (const parts of batch) {
                if (parts.length) documents++;
                repositoryChunks.push(...parts);
            }
        }
        if (!repositoryChunks.length) return res.status(422).json({message: "No supported source files found."});
        const indexId = createHash("sha256").update((process.env.GEMINI_API_KEY?.trim() ? "v3:" : "lexical2:") + repoData.id + ":" + treeData.sha).digest("hex");
        await collection(req.session.user.id, indexId).index(repositoryChunks);

        return res.status(200).json({
            success: true,
            repository: {
                name: repoData.name,
                fullName: repoData.full_name,
                description: repoData.description,
                owner: repoData.owner.login,
                language: repoData.language,
                stars: repoData.stargazers_count,
                forks: repoData.forks_count,
                defaultBranch: repoData.default_branch,
                githubUrl: repoData.html_url
            },
            truncated: !!treeData.truncated,
            totalFiles: allFiles.length,
            usefulFiles: usefulFiles.length,
            documents,
            chunks: repositoryChunks.length,
            embeddings: repositoryChunks.length,
            indexId
        });
    } catch (error) {
        return failure(res, error);
    }
});

// ==============================
// Chat Route
// ==============================
app.post("/api/chat", async (req, res) => {
    try {
        const {question, history = [], indexId} = req.body || {};
        if (typeof question !== "string" || !question.trim() || question.length > 2000 || question.includes("\0") ||
            typeof indexId !== "string" || !/^[a-f0-9]{64}$/.test(indexId) || !Array.isArray(history) ||
            history.length > 10 || history.some(m => !["user","assistant"].includes(m?.role) ||
                typeof m.content !== "string" || m.content.length > 8000)) {
            return res.status(400).json({message: "Provide a valid question and repository index."});
        }
        if (!await allow(req.session.user.id, "chat")) return res.status(429).json({message: "Daily question limit reached. Try again tomorrow."});
        const topChunks = await collection(req.session.user.id, indexId).search(question);
        if (!Array.isArray(topChunks) || topChunks.some(c => typeof c?.path !== "string" || typeof c.content !== "string")) throw new Error("Invalid search result");
        if (!topChunks.length) return res.status(404).json({message: "Index unavailable. Analyze the repository again."});
        const context = topChunks
            .map(chunk => `FILE: ${chunk.path}\n\n${chunk.content}`)
            .join("\n\n--------------------------\n\n");

        const conversation = history.slice(-3)
            .map(msg => `${msg.role.toUpperCase()}: ${msg.content.slice(0,800)}`)
            .join("\n\n");

        const prompt = `
You are RepoLens AI, an expert software engineer.

Write concise plain text in short paragraphs. Avoid Markdown headings, tables, bold, bullets, decorative symbols and inline backticks. Preserve necessary punctuation, file paths, identifiers and URLs. Only use fenced blocks for actual code.

Use the previous conversation when it helps answer follow-up questions like:
- explain more
- give an example
- where is it implemented
- simplify this
- what about that

Only answer using the repository context.

If the answer is not present in the repository context, say:
"I couldn't find this information in the repository."

Previous Conversation:

${conversation || "No previous conversation."}

=============================

Repository Context:

${context}

=============================

Current Question:

${question}
`;

        if (!process.env.GEMINI_API_KEY?.trim()) {
            const answer = process.env.GROQ_API_KEY?.trim() ? await groq(prompt, topChunks) : excerpts(topChunks);
            return res.json({success:true, answer:plainAnswer(answer), chunks:topChunks.map(({path, score}) => ({path, score}))});
        }
        const aiResponse = await gemini(client => client.generateContent({
            model: "gemini-flash-latest",
            config: {maxOutputTokens: 2048},
            contents: prompt
        })).catch(() => null);

        return res.json({
            success: true,
            answer: plainAnswer(aiResponse?.text || excerpts(topChunks)),
            chunks: topChunks.map(({path, score}) => ({path, score}))
        });
    } catch (error) {
        return failure(res, error);
    }
});

app.use("/api", (req,res) => res.status(404).json({message:"Unknown API route."}));
app.use((err,req,res,next) => {
    if (res.headersSent) return next(err);
    const status = [400,413,415].includes(err.status) ? err.status : 500;
    if (status === 500) console.error("Unhandled request failure", err.name);
    res.status(status).json({message:status === 500 ? "Unexpected server error." :
        status === 413 ? "Request too large." : "Send a valid JSON request."});
});

if (require.main === module) app.listen(process.env.PORT || 5000);
module.exports = app;
