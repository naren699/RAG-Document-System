# FARE RAG — Setup Guide

Guide to clone, install, and run the FARE RAG Document Q&A system.

---

## 1. Prerequisites

Install these once:

- **Python 3.10 or newer** — https://www.python.org/downloads/ (check "Add Python to PATH" during install on Windows)
- **Node.js 20 or newer** — https://nodejs.org/
- **Git** — https://git-scm.com/
- **A Groq API key (free)** — sign up at https://console.groq.com/ → API Keys → Create new key. Free tier gives 200,000 tokens/day per account. Each teammate should create their own.

---

## 2. Clone the repository

```bash
git clone https://github.com/YOUR_USERNAME/YOUR_REPO.git
cd YOUR_REPO
```

---

## 3. Backend setup

### Create a virtual environment and install dependencies

**Windows (PowerShell):**
```powershell
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

**Mac / Linux:**
```bash
cd backend
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
```

This installs FastAPI, ChromaDB, sentence-transformers, PyTorch, and related packages. **Expect 5-10 minutes** depending on internet speed. The 5 GB ColPali vision model is **not** downloaded here — only if you later enable ColPali and run a query.

### Create your `.env` file

The `.env` file holds your API keys and is NOT in the repo (it's gitignored). Each teammate creates their own:

**Windows:**
```powershell
copy .env.example .env
notepad .env
```

**Mac / Linux:**
```bash
cp .env.example .env
nano .env   # or your editor of choice
```

Fill in at minimum:

```ini
LLM_PROVIDER=groq
GROQ_API_KEY=gsk_your_own_groq_key_here
GROQ_MODEL=openai/gpt-oss-20b

SCORE_THRESHOLD=-2.0
CHROMA_DB_PATH=./chroma_db
EMBEDDING_MODEL=all-MiniLM-L6-v2
CHUNK_SIZE=500
CHUNK_OVERLAP=50

# Keep ColPali OFF unless you have a GPU or 16GB+ free RAM
COLPALI_ENABLED=false
COLPALI_MODEL=vidore/colpali-v1.2

HOST=0.0.0.0
PORT=8000
```

**Important:** paste your own Groq key after `GROQ_API_KEY=`. Do not share this key with anyone.

---

## 4. Frontend setup (new terminal)

```bash
cd YOUR_REPO/frontend
npm install
```

Takes 1-3 minutes. No `.env` file is needed for the frontend.

---

## 5. Run both services

Keep both terminals open.

### Terminal 1 — Backend

**Windows:**
```powershell
cd YOUR_REPO\backend
.\venv\Scripts\Activate.ps1
python -I -m uvicorn app:app --reload --port 8000
```

**Mac / Linux:**
```bash
cd YOUR_REPO/backend
source venv/bin/activate
python -I -m uvicorn app:app --reload --port 8000
```

> **Why `-I`?** It prevents a naming conflict between the local `llm_provider.py` file and a pip package of the same name. If you skip it, you get `ImportError: cannot import name 'query_llm'`.

First startup downloads two embedding models from HuggingFace (~500 MB total, one-time). You'll see progress bars. When ready:

```
FARE backend ready
INFO: Application startup complete.
```

### Terminal 2 — Frontend

```bash
cd YOUR_REPO/frontend
npm run dev
```

You'll see a URL like `http://localhost:5173`. Open it in a browser.

---

## 6. Smoke test

In the browser:

1. Upload any small PDF in the **Documents** panel on the left
2. Ask a question about it in the **Ask** panel on the right
3. You should get a streamed answer with:
   - A green **Grounding** chip (if the answer is backed by the doc)
   - An **AI Hallucination** chip (populates a few seconds after the answer)
   - **Sources** collapsible showing which chunks were used

If this works, your setup is complete.

---

## Troubleshooting

| Problem | Fix |
|---|---|
| `ImportError: cannot import name 'query_llm' from 'llm_provider'` | You forgot the `-I` flag. Use `python -I -m uvicorn app:app --reload --port 8000` |
| `GROQ_API_KEY is required` on backend startup | Your `.env` is missing or the key line is blank. Check Step 3 |
| `vite: not recognized as an internal or external command` | You skipped `npm install`. Run it in the `frontend` folder |
| Frontend says `Cannot reach backend on port 8000` | Backend terminal crashed. Look at the backend terminal for the actual error |
| `429 rate_limit_exceeded` from Groq | Your daily 200k-token free quota hit. Wait 24 hours or create a second Groq account |
| ColPali `memory allocation failed` | Your laptop can't run ColPali (needs ~6-12 GB RAM). Set `COLPALI_ENABLED=false` in `.env` and restart backend |
| First ColPali query hangs for 5-10 minutes | ColPali is downloading its 5 GB model. Watch the backend terminal for a progress bar. Don't kill it |
| `npm install` fails on Windows with native build errors | Install Visual Studio Build Tools, or try `npm install --no-optional` |
| ChromaDB complains about corrupted database | Delete `backend/chroma_db/` folder and re-upload your documents |

---

## Optional — Enabling ColPali (visual page retrieval)

ColPali is the vision-based retriever for pages with charts, tables, and figures. It's disabled by default because it needs a GPU or at least 6 GB of free RAM.

To enable:

1. Edit `.env`: set `COLPALI_ENABLED=true`
2. Restart the backend
3. First query will download the ColPali model (~5 GB, one-time)
4. Re-upload any documents that were uploaded before you turned ColPali on (old docs weren't indexed with ColPali)

If you have access to a CUDA GPU, ColPali runs ~100x faster. On a DGX or Google Colab, embedding takes milliseconds instead of minutes.

---

## Project structure

```
YOUR_REPO/
├── backend/
│   ├── app.py                 # FastAPI routes
│   ├── retriever.py           # Hybrid text + ColPali retrieval
│   ├── colpali_processor.py   # ColPali embedding
│   ├── llm_provider.py        # Groq / Gemini / Claude / OpenRouter adapters
│   ├── vector_store.py        # ChromaDB wrappers
│   ├── .env                   # YOUR API keys (NEVER commit)
│   ├── .env.example           # Template with no secrets
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── App.jsx            # Main UI layout
│   │   ├── components/
│   │   │   ├── AnswerCard.jsx # Answer display with hallucination score
│   │   │   └── Toast.jsx
│   │   └── index.css
│   └── package.json
├── config/
│   └── eval_targets.json      # Pre-registered evaluation targets
├── eval/
│   └── results/               # Phase 3-8 evaluation output JSONs
└── SETUP.md                   # This file
```

---

## Need help?

- Groq docs: https://console.groq.com/docs
- FastAPI docs: https://fastapi.tiangolo.com/
- Vite docs: https://vitejs.dev/
- ColPali paper: https://arxiv.org/abs/2407.01449
