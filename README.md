# StudyMind Backend

REST API, document ingestion pipeline, retrieval-augmented generation (RAG) engine, and stdio MCP server for [StudyMind](https://studymind-sumitsahu-plum.vercel.app).

Companion frontend repository: [studymind-frontend](https://github.com/SumitSahu8817/studymind-frontend)

## Overview

Students upload lecture PDFs, photos of handwritten notes, or pasted summaries into isolated notebooks. This backend extracts and chunks text with page-level provenance, stores vector embeddings in MongoDB Atlas, runs a bounded tool-calling loop over retrieved passages to produce cited answers, and generates grounded cheat sheets, flashcards, and adaptive MCQs.

## Architecture

```
                        +-----------------------------+
                        |  React Client (Vercel)      |
                        +--------------+--------------+
                                       | HTTPS / SSE
                                       v
+-------------------------------------------------------------------------+
| Express API (src/app.js)                                                |
|  - helmet, CORS whitelist (CLIENT_URL), JSON body limit (1 MB)          |
|  - Rate limits: global IP, auth routes, per-user chat, demo IP          |
|  - Daily UTC quotas (user.usageCounters)                                |
+------+-------------------------+--------------------------+-------------+
       |                         |                          |
       v                         v                          v
  Controllers             Shared Services (src/services/)    MCP Server
  (HTTP / SSE) <-------->  - authService, emailService  <-> (mcp/server.js)
                           - ingestionService, embedding     Stdio JSON-RPC
                           - retrievalService, chatService   scoped via JWT
                           - studyService, quizService
                           - shareService, quotaService
                                 |
          +----------------------+----------------------+
          |                      |                      |
          v                      v                      v
   MongoDB Atlas            Groq API               Google Gemini
   - Mongoose models        - Agentic tool loop    - gemini-embedding-001
   - $vectorSearch on         + SSE streaming        (768-dim vectors)
     chunks (vector_index)  - Strict JSON extraction
```

## Key Design Decisions

- **Split LLM and embedding providers:** Groq serves fast chat completions and structured JSON extraction, while `embeddingService.js` calls Gemini (`gemini-embedding-001`, 768 dimensions) because Groq does not expose an embeddings endpoint. Keeping embeddings behind one service module makes swapping providers straightforward.
- **Provenance-first ingestion:** PDFs are parsed per page with `pdfjs-dist` (`Page N`), while images run through a two-step `tesseract.js` OCR preview (`POST /api/ocr`) so noisy text can be edited before saving (`Image`). Scanned PDFs with fewer than 40 selectable characters fail early with guidance instead of indexing garbage.
- **Pre-filtered vector search with local fallback:** `retrievalService.js` runs MongoDB Atlas `$vectorSearch` pre-filtered strictly by `userId` and `notebookId`. If an Atlas vector index is unavailable or still syncing, it falls back to cosine similarity over the notebook's scoped chunks.
- **Shared service layer for HTTP and MCP:** Both Express controllers and `mcp/server.js` call the same functions under `src/services/`. The MCP entrypoint sets `MCP_STDIO=true` before initializing modules so application logs write to `stderr` instead of corrupting JSON-RPC frames on `stdout`.
- **Cold-start resilience:** `server.js` binds the HTTP port before `connectDBWithRetry()` finishes so `/api/health` responds immediately (`503 degraded` until connected, `200 ok` once ready) rather than refusing connections during Render wake-ups.

## Tech Stack

- **Runtime & Framework:** Node.js (ES modules), Express 4
- **Database:** MongoDB Atlas with Mongoose + Atlas Vector Search
- **AI & OCR:** Groq REST API, Google Gemini Embeddings API, `pdfjs-dist`, `tesseract.js`
- **Auth & Security:** `bcryptjs`, `jsonwebtoken`, HMAC-SHA256 email OTPs via Brevo v3 API, `helmet`, `cors`, `express-rate-limit`, `zod`, `multer` (memory storage)
- **MCP:** `@modelcontextprotocol/sdk` (stdio transport)

## Project Layout

```
server/
├── mcp/
│   ├── server.js             # Stdio MCP server exposing 4 study tools
│   └── stdioEnv.js           # Routes info logs to stderr for clean JSON-RPC stdout
├── scripts/
│   └── seedSample.js         # Seeds public demo workspace (OS, DBMS, DSA)
├── seed/
│   └── sampleNotebook.js     # Curated per-user Sample Prep Notebook dataset (OS, DBMS, Core CS)
├── src/
│   ├── config/
│   │   ├── db.js             # Non-blocking MongoDB connect + retry backoff
│   │   └── env.js            # Zod schema validation & requireEnv()
│   ├── controllers/          # Thin HTTP & SSE request handlers
│   ├── middleware/           # auth, validate, upload, rateLimit, quota, errorHandler
│   ├── models/               # User, Notebook, Source, Chunk, ChatMessage, CheatSheet, FlashcardSet, QuizAttempt, TopicStat
│   ├── routes/               # health, auth, notebooks, ocr, share, demo, admin
│   ├── services/             # Core domain logic shared by API & MCP
│   ├── utils/                # chunker, otp, cache (10-min TTL), logger (secret redaction)
│   ├── app.js
│   └── server.js
├── .env.example
└── package.json
```

## Prerequisites

- Node.js 20+ (developed on Node 22)
- A MongoDB Atlas cluster (M0 free tier works)
- API keys for [Groq](https://console.groq.com/keys), [Google AI Studio](https://aistudio.google.com/apikey), and [Brevo](https://www.brevo.com/)

## Local Setup

1. Clone the repository and install dependencies:

```bash
git clone https://github.com/SumitSahu8817/studymind-backend.git
cd studymind-backend
npm install
```

2. Create your `.env` file from the template:

```bash
cp .env.example .env
```

Fill in the required values in `.env` (see the environment reference below).

3. Configure MongoDB Atlas:
   - Under **Network Access**, whitelist your IP or `0.0.0.0/0` (needed when deploying to Render).
   - After seeding or uploading your first source so the `chunks` collection exists, open **Atlas Search & Vector Search** and create an index named `vector_index` on `studymind.chunks` using the JSON editor:

```json
{
  "fields": [
    {
      "type": "vector",
      "path": "embedding",
      "numDimensions": 768,
      "similarity": "cosine"
    },
    {
      "type": "filter",
      "path": "userId"
    },
    {
      "type": "filter",
      "path": "notebookId"
    }
  ]
}
```

4. Configure Brevo transactional email:
   - Verify your sender email in Brevo under **Senders & IP -> Senders**.
   - Generate a **v3 API key** (`xkeysib-...`, not an `xsmtpsib-...` SMTP password) with transactional email permission.

5. Start the server (and optionally seed the public demo notebook):

```bash
npm run dev       # Development with node --watch
npm start         # Production
npm run seed      # Seed public demo workspace for /demo
```

Verify it is running:

```bash
curl http://localhost:5000/api/health
```

Expected response once connected:

```json
{ "status": "ok", "db": "connected", "uptime": 12 }
```

## Environment Variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `PORT` | No | `5000` | HTTP listen port |
| `NODE_ENV` | No | `development` | `development`, `production`, or `test` |
| `MONGODB_URI` | Yes | — | MongoDB Atlas connection string |
| `JWT_SECRET` | Yes | — | Secret (32+ chars recommended) for JWT signing and OTP HMAC hashing |
| `JWT_EXPIRES_IN` | No | `7d` | Access token lifetime |
| `CLIENT_URL` | Yes | `http://localhost:5173` | Comma-separated allowed CORS origins (no trailing slash) |
| `GROQ_API_KEY` | Yes | — | Groq API key |
| `GROQ_MODEL` | No | `openai/gpt-oss-120b` | Chat completion model ID active on your Groq account |
| `GEMINI_API_KEY` | Yes | — | Google Gemini API key for embeddings |
| `EMBEDDING_MODEL` | No | `gemini-embedding-001` | Embedding model name |
| `EMBEDDING_DIMENSIONS` | No | `768` | Vector size matching Atlas `vector_index` |
| `BREVO_API_KEY` | Yes | — | Brevo v3 API key (`xkeysib-...`) |
| `BREVO_SENDER_EMAIL` | Yes | — | Verified sender address in Brevo |
| `BREVO_SENDER_NAME` | No | `StudyMind` | Email sender display name |
| `ADMIN_EMAILS` | No | `""` | Comma-separated emails granted `admin` role |
| `MCP_USER_TOKEN` | MCP only | `""` | Verified user's JWT for running `mcp/server.js` |
| `MAX_PDF_MB` | No | `10` | Max PDF upload size in MB |
| `MAX_IMAGE_MB` | No | `5` | Max image upload size in MB |
| `MAX_TEXT_CHARS` | No | `50000` | Max characters per pasted or OCR-reviewed note |
| `DAILY_CHAT_LIMIT` | No | `50` | Daily UTC chat quota per user |
| `DAILY_UPLOAD_LIMIT` | No | `10` | Daily UTC source upload quota per user |
| `DAILY_GENERATION_LIMIT` | No | `10` | Daily UTC quota for cheat sheets, flashcards, and quizzes |

## API Endpoints

- `GET /`, `GET /api/health` — Service status and database readiness
- `POST /api/auth/signup`, `verify-otp`, `resend-otp`, `login`, `forgot-password`, `reset-password` — Auth and email OTP flows
- `GET /api/auth/me`, `PATCH /api/auth/onboarding` — Authenticated user profile, daily quota usage, and onboarding state
- `GET/POST /api/notebooks`, `POST /api/notebooks/sample`, `GET/PATCH/DELETE /api/notebooks/:id`, `PATCH /api/notebooks/:id/share` — Notebook management and idempotent sample workspace loader (zero quota cost)
- `POST /api/ocr` — Stateless image-to-text OCR preview via Tesseract
- `GET/POST/DELETE /api/notebooks/:id/sources` — PDF upload (`202` async indexing), text/OCR save, source deletion
- `GET /api/notebooks/:id/chunks/:chunkId`, `GET /api/notebooks/:id/chunks/resolve` — Owner-only chunk text + parent source metadata lookup for the Source Inspector drawer
- `GET/POST/DELETE /api/notebooks/:id/chat` — SSE-streamed agentic RAG doubt solver with citations
- `GET/POST /api/notebooks/:id/cheatsheet` — Source-hashed cached KaTeX cheat sheet generation
- `GET/POST /api/notebooks/:id/flashcards` — Grounded flashcard sets
- `POST /api/notebooks/:id/quiz/generate`, `POST .../submit`, `GET .../history`, `GET .../history/:attemptId`, `GET /api/notebooks/:id/weak-areas` — Adaptive MCQs, per-option feedback, saved attempt review, and weak-topic tracking
- `GET /api/share/:shareToken`, `POST /api/share/:shareToken/copy` — Read-only public links and workspace cloning
- `GET /api/demo`, `POST /api/demo/chat` — Public unauthenticated demo workspace
- `GET /api/admin/users` — Admin user/usage overview (`ADMIN_EMAILS`)

## MCP Server

`mcp/server.js` exposes four tools scoped to the user identified by `MCP_USER_TOKEN`:

- `query_knowledge_base` (`notebookId`, `query`)
- `extract_cheat_sheet` (`notebookId`, `sourceId?`)
- `get_weak_areas` (`notebookId`)
- `generate_targeted_mcqs` (`notebookId`, `topic`, `count`)

Run with MCP Inspector:

```bash
npx @modelcontextprotocol/inspector node mcp/server.js
```

Or add to an MCP host config:

```json
{
  "mcpServers": {
    "studymind": {
      "command": "node",
      "args": ["/absolute/path/to/studymind-backend/mcp/server.js"],
      "env": {
        "MCP_USER_TOKEN": "<jwt-from-browser-localStorage>"
      }
    }
  }
}
```

## Deployment (Render)

1. Create a **Node** Web Service connected to `studymind-backend` (`main` branch).
2. Set **Build Command** to `npm install`, **Start Command** to `npm start`, and **Health Check Path** to `/api/health`.
3. Add all environment variables from `.env.example`, setting `NODE_ENV=production` and `CLIENT_URL` to your exact Vercel domain (e.g. `https://studymind-sumitsahu-plum.vercel.app`).
4. Run `npm run seed` once against the production `MONGODB_URI` if you want the `/demo` workspace populated.
