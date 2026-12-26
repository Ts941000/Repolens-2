<div align="center">

# 🚀 RepoLens

### AI-Powered Codebase Intelligence Platform

Analyze any public GitHub repository using Retrieval-Augmented Generation (RAG), semantic search, and AI-powered code understanding.

![GitHub](https://img.shields.io/badge/Node.js-Backend-green)
![JavaScript](https://img.shields.io/badge/JavaScript-ES6-yellow)
![Express](https://img.shields.io/badge/Express.js-Framework-black)
![Gemini](https://img.shields.io/badge/Gemini-Gemini--Powered-blue)
![License](https://img.shields.io/badge/License-ISC-orange)

</div>

---

# 📌 Overview

RepoLens is an AI-powered developer assistant that understands GitHub repositories.

Instead of manually exploring hundreds or thousands of files, users simply provide a GitHub repository URL and ask questions in natural language.

RepoLens analyzes the repository, indexes important source files, performs semantic retrieval using Retrieval-Augmented Generation (RAG), and provides intelligent answers backed by relevant code.

---

# ✨ Features

- 🔍 Analyze any public GitHub repository
- 📂 Automatic repository indexing
- 📄 Multi-file source code extraction
- ✂️ Intelligent code chunking
- 🧠 Semantic Retrieval (RAG)
- 🤖 Source search with optional Groq or Gemini Q&A
- ⚡ Fast GitHub API integration
- 🎨 Modern responsive UI
- 🔒 Secure API key management using `.env`

---

# 🛠 Tech Stack

### Frontend

- HTML5
- CSS3
- JavaScript (ES6)

### Backend

- Node.js
- Express.js

### APIs

- GitHub REST API
- Gemini API and Supabase pgvector

### AI

- Retrieval-Augmented Generation (RAG)
- Semantic Search
- Code Chunking
- Embeddings

---

# 🏗 Project Architecture

```text
                GitHub Repository
                        │
                        ▼
             Repository Analysis
                        │
                        ▼
             Source File Extraction
                        │
                        ▼
                 Code Chunking
                        │
                        ▼
                 Semantic Search
                        │
                        ▼
               Relevant Chunks
                        │
                        ▼
                  Gemini Response
                        │
                        ▼
             AI-Powered Answer
```

---

## Setup

Use a personal, noncommercial Vercel Hobby project with the repository root as the project directory. Use Node 22 or 24. Run npm ci and node --test server.test.js from Backend/. The test mocks external APIs.

1. Register a GitHub OAuth app with homepage https://repolens-2.vercel.app and callback https://repolens-2.vercel.app/api/auth/github/callback.
2. Skip AI credentials for local keyword vector search with excerpt answers. Optionally add a Groq Free API key for generated explanations.
3. Create a dedicated Supabase Free project. In SQL Editor run [Backend/supabase.sql](Backend/supabase.sql). Use the project URL and a server-side secret API key (sb_secret_...). Do not use an anon or publishable key.
4. In Vercel add these server variables to Production and redeploy.

| Variable | Value |
| --- | --- |
| APP_URL | https://repolens-2.vercel.app |
| GITHUB_CLIENT_ID | OAuth client ID |
| GITHUB_CLIENT_SECRET | OAuth client secret |
| SESSION_SECRET | A stable random 32-byte value, generated below |
| GROQ_API_KEY | Optional Groq key for AI summaries |
| GEMINI_API_KEY | Optional Gemini key overrides Groq and lexical retrieval |
| SUPABASE_URL | Project URL including https:// |
| SUPABASE_SECRET_KEY | Supabase secret key |
| GITHUB_TOKEN | Optional read-only public repository token to increase GitHub API limits |

    node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"

For local development use Backend/.env, APP_URL=http://localhost:5000 and a separate GitHub OAuth app with callback http://localhost:5000/api/auth/github/callback. Run npm start from Backend/. Never commit credentials.

## Limits and data

Signed cookies expire after eight hours. The OAuth access token is discarded after reading the GitHub profile. Public repository sampling covers at most 20 supported files under 100 KB each and the first 3000 characters per file. Questions use the closest five excerpts. Each GitHub account gets five analysis attempts and 25 question attempts per database day. Provider quotas also apply. Search excludes indexes older than seven days. The setup performs no deletions. Review database size and manage retention separately. Gemini free-tier data may be used for product improvement.

Optional external open-source Chroma v2 support uses VECTOR_STORE=chroma, CHROMA_URL, CHROMA_TENANT, CHROMA_DATABASE and CHROMA_API_KEY (x-chroma-token). This bypasses Supabase quotas and cleanup. Configure limits and retention separately before using that mode publicly.

# 👨‍💻 Author

**Tejash Sharma**

LinkedIn:
> https://www.linkedin.com/in/tejash-sharma

GitHub:
> https://github.com/Ts941000

---

# ⭐ Support

If you found this project useful, consider giving it a ⭐ on GitHub.

It helps the project reach more developers.

---

<div align="center">

### Built with ❤️ using Node.js, Express, GitHub API and Gemini

</div>
## Verification before release

From Backend run npm ci and npm test. From tests run npm ci, then run the following from the project root:

    node tests/db.mjs
    node tests/test.js

Set CHROME_PATH to a Chrome executable if it is outside the standard Windows location. Browser tests mock the API and use a temporary browser profile. Database tests use an isolated local PostgreSQL instance. Preview deployments need their own APP_URL, OAuth callback and test credentials for live sign-in. Missing configuration disables API access. Use a separate test database and keep production secrets out of previews.
