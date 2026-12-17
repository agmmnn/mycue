<div align="center">
  <img src="assets/icon.png" width="120" alt="MyCue Logo" />

# MyCue

**A fast, local-first desktop AI meeting & interview assistant for macOS and Windows.**

Bring your own API keys or run fully local models — no bots joining your calls, no paywalls, and no telemetry.

</div>

---

## Features

- **Live Overlay & Screen Understanding** — Real-time answers, code explanations, and visual diagrams in a lightweight overlay that stays hidden from screen shares.
- **Bot-Free Meeting Notes** — Captures microphone and system audio locally to generate structured summaries, action items, and follow-ups after Zoom, Google Meet, or Teams calls without joining as a participant.
- **Auto Answer** — Automatically detects questions directed at you during meetings using heuristic filtering + LLM turn judgment, with instant barge-in cancellation when you start speaking.
- **Modes & Reference Files** — Built-in and custom modes (Technical Interview, Team Meet, Sales, Lecture, etc.) with custom instructions, indexed reference documents (local RAG + reranking), and customizable note sections.
- **Profile Intelligence & Role Insight** — Upload your résumé and job descriptions (file, pasted text, or URL) for grounded first-person answers, company research dossiers, cover letters, and CV-to-JD fit analysis.
- **Negotiation Coaching** — Detects compensation and offer cues in real time and surfaces tactical coaching cards with suggested phrasing and a pause timer.
- **Web Search** — Optional live web search in chat and company research powered by your own Tavily API key.
- **Privacy & Local-First** — Upstream analytics, install pings, promo toasters, and usage outboxes are disabled by default. All transcripts, notes, and profile data stay in a local SQLite database.

---

## Supported Providers

| Category | Providers |
| :--- | :--- |
| **LLMs** | OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, Codex CLI, Ollama (local) |
| **Speech-to-Text** | Local Whisper / Cohere / Parakeet / Nemotron, Apple Speech, Deepgram, OpenAI, Groq, ElevenLabs, Azure |
| **Web Search** | Tavily (BYOK) |
| **Embeddings & Reranking** | Local ONNX (`multilingual-e5-small`, `ms-marco-MiniLM-L-6-v2`), Ollama, OpenRouter, Voyage |

---

## Getting Started

### Prerequisites

- **OS:** macOS 12+ or Windows 10/11
- **Node.js:** `>= 22.13.0`
- **Rust** *(optional, only needed to compile the native system-audio capture module)*

### Install & Run

```bash
git clone https://github.com/agmmnn/mycue.git
cd mycue
npm install
```

Build and launch the desktop app:

```bash
npm run build && npm run build:electron
NODE_ENV=production ./node_modules/.bin/electron .
```

Or run in development mode with Vite hot reload:

```bash
npm run app:dev
```

To compile the Rust native module for system-audio capture:

```bash
npm run build:native
```

### Useful Scripts

| Command | Description |
| :--- | :--- |
| `npm run build` | Type-check renderer (`tsc`) and build production UI with Vite |
| `npm run build:electron` | Fast esbuild bundle of Electron runtime entrypoints (~1s) |
| `npm run build:electron:all` | Build all files under `electron/` (for legacy standalone scripts) |
| `npm run typecheck:electron` | Type-check Electron main process (`electron/tsconfig.json`) |
| `npm run typecheck:ts7` | Type-check renderer (`tsconfig.json`) |
| `npm run app:build` | Package desktop installers for the current platform |

---

## Project Structure

```text
mycue/
├── electron/                  # Electron main process, IPC, audio, RAG, LLM, SQLite
│   ├── services/autoAnswer/   # Open-source Auto Answer engine & turn judge
│   ├── services/knowledge/    # Profile Intelligence, Role Insight, Negotiation, OKF packs
│   ├── services/webSearch/    # Chat web search & Tavily provider
│   └── rag/                   # Local embeddings, sqlite-vec vector store, rerankers
├── src/                       # React + Vite + Tailwind renderer UI
│   └── components/            # Launcher, Overlay, Settings, Modes, Role Insight, Negotiation
├── native-module/             # Rust native addon (system audio & capture helpers)
└── scripts/                   # Build, packaging, and native rebuild scripts
```

---

## License & Attribution

MyCue is a streamlined fork of Natively with upstream paywalls, commercial billing, promo overlays, and telemetry removed, and previously private features (Auto Answer, Modes Manager UI, Profile Intelligence, Role Insight, Negotiation Coaching, and Tavily Search) implemented directly in this repository.

Usage is governed by the [LICENSE](LICENSE) file in this repository (personal, educational, research, and non-commercial use).
