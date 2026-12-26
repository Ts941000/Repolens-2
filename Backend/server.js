require("dotenv").config({path: __dirname + "/.env"});
const express = require("express");
const {createHash} = require("node:crypto");
const {groq, excerpts} = require("./free");
const {gemini} = require("./Gemini");
const {collection, allow} = require("./storage");
const app = express();

require("./auth")(app);
app.use(express.json({limit: "256kb"}));
if (!process.env.VERCEL) app.use(express.static(__dirname + "/../frontend"));

function failure(res, error) {
    const message = /^(Gemini |GEMINI_API_KEY |Chroma |Configure SUPABASE_|Supabase request|Configure CHROMA_|Unable to fetch|GitHub API)/.test(error.message)
        ? error.message : "Repository service unavailable. Check server connections and try again.";
    console.error(message);
    return res.status(502).json({success: false, message});
}

app.post("/api/repositories", async (req, res) => {
    const { repoUrl } = req.body || {};

    if (typeof repoUrl !== "string") {
        return res.status(400).json({
            success: false,
            message: "Repository URL is required"
        });
    }

    const match = repoUrl.match(
        /^https?:\/\/github\.com\/([a-zA-Z0-9-]+)\/([a-zA-Z0-9_.-]+?)(?:\.git)?\/?(?:[?#].*)?$/
    );

    if (!match || /^\.+$/.test(match[2])) {
        return res.status(400).json({
            success: false,
            message: "Please enter a valid GitHub repository URL."
        });
    }

    const owner = match[1];
    const repo = match[2];

    try {
        if (!await allow(req.session.user.id, "index")) return res.status(429).json({message: "Daily limit reached. Try again tomorrow."});
        const githubHeaders = {
            "Accept": "application/vnd.github+json",
            ...(process.env.GITHUB_TOKEN && {
                Authorization: `Bearer ${process.env.GITHUB_TOKEN}`
            })
        };

        const githubResponse = await fetch(
            `https://api.github.com/repos/${owner}/${repo}`,
            { headers: githubHeaders }
        );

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
                    message: "GitHub API rate limit exceeded."
                });
            }
            throw new Error("GitHub API request failed");
        }

        const repoData = await githubResponse.json();

        if (repoData.private || repoData.visibility !== "public") return res.status(403).json({message: "Only public repositories are supported."});

        const treeResponse = await fetch(
            `https://api.github.com/repos/${owner}/${repo}/git/trees/${encodeURIComponent(repoData.default_branch)}?recursive=1`,
            { headers: githubHeaders }
        );

        if (!treeResponse.ok) {
            throw new Error("Unable to fetch repository tree");
        }

        const treeData = await treeResponse.json();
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
            if (file.type !== "blob" || file.size > 100000 || /(?:lock\.json|\.min\.js)$/i.test(file.path)) return false;
            const path = file.path.toLowerCase();
            if (ignoredFolders.some(folder => path.startsWith(folder))) {
                return false;
            }
            return allowedExtensions.some(ext => path.endsWith(ext));
        });

        const priority = f => /^(readme\.md|package\.json|(?:src\/)?(?:index|app|main|server)\.\w+)$/i.test(f.path) ? 0 : 1;
        const filesToProcess = usefulFiles.sort((a,b) => priority(a)-priority(b)).slice(0, 20);
        let documents = 0;
        const repositoryChunks = [];

        for (const file of filesToProcess) {
            const fileResponse = await fetch(
                `https://api.github.com/repos/${owner}/${repo}/git/blobs/${file.sha}`,
                { headers: githubHeaders }
            );

            if (!fileResponse.ok) throw new Error("Unable to fetch GitHub file.");

            const fileData = await fileResponse.json();
            if (!fileData.content) continue;

            const decodedContent = Buffer.from(
                fileData.content,
                "base64"
            ).toString("utf8");

            documents++;

            const chunkSize = 1500;
            for (let i = 0; i < Math.min(decodedContent.length, chunkSize * 2); i += chunkSize) {
                const slice = decodedContent.slice(i, i + chunkSize).trim();
                if (slice) {
                    repositoryChunks.push({
                        path: file.path,
                        content: slice
                    });
                }
            }
        }

        if (!repositoryChunks.length) return res.status(422).json({message: "No supported source files found."});
        const indexId = createHash("sha256").update((process.env.GEMINI_API_KEY?.trim() ? "v2:" : "lexical1:") + repoData.id + ":" + treeData.sha).digest("hex");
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
        if (typeof question !== "string" || !question.trim() || question.length > 8000 ||
            typeof indexId !== "string" || !/^[a-f0-9]{64}$/.test(indexId) || !Array.isArray(history) ||
            history.length > 10 || history.some(m => !["user","assistant"].includes(m?.role) ||
                typeof m.content !== "string" || m.content.length > 8000)) {
            return res.status(400).json({message: "Provide a valid question and repository index."});
        }
        if (!await allow(req.session.user.id, "chat")) return res.status(429).json({message: "Daily question limit reached. Try again tomorrow."});
        const topChunks = await collection(req.session.user.id, indexId).search(question);
        if (!topChunks.length) return res.status(404).json({message: "Index unavailable. Analyze the repository again."});
        const context = topChunks
            .map(chunk => `FILE: ${chunk.path}\n\n${chunk.content}`)
            .join("\n\n--------------------------\n\n");

        const conversation = history.slice(-3)
            .map(msg => `${msg.role.toUpperCase()}: ${msg.content.slice(0,800)}`)
            .join("\n\n");

        const prompt = `
You are RepoLens AI, an expert software engineer.

Continue the conversation naturally.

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
            return res.json({success:true, answer, chunks:topChunks.map(({path, score}) => ({path, score}))});
        }
        const aiResponse = await gemini(client => client.generateContent({
            model: "gemini-flash-latest",
            config: {maxOutputTokens: 2048},
            contents: prompt
        }));

        return res.json({
            success: true,
            answer: aiResponse.text || "No answer returned. Try rephrasing your question.",
            chunks: topChunks.map(({path, score}) => ({path, score}))
        });
    } catch (error) {
        return failure(res, error);
    }
});

// ==============================
// Start Server (local dev) & Export App (Vercel serverless)
// ==============================
const PORT = process.env.PORT || 5000;

if (require.main === module) {
    app.listen(PORT, () => {
        console.log(`RepoLens server running on port ${PORT}`);
    });
}

module.exports = app;
