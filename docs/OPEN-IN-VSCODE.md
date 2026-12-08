# Open and run CodeArena in VS Code

## 1. Install once

- [VS Code](https://code.visualstudio.com/)
- [Node.js 20 or newer](https://nodejs.org/)
- [PostgreSQL 16](https://www.postgresql.org/download/) (or use your free Neon database URL)
- Optional: Go 1.22+ and Docker, only for the sandbox runner

## 2. Open the folder

Unzip `codearena.zip`, then in VS Code choose **File → Open Folder…** and pick the `codearena` folder.
Accept the pop-up that offers the recommended extensions.

## 3. Set up the database

Create a Postgres database called `codearena`, or copy your Neon connection string.
Create `services/api/.env` with:

```
DATABASE_URL=postgres://codearena:codearena@localhost:5432/codearena
JWT_SECRET=any-long-random-text
CORS_ORIGIN=http://localhost:3000
AI_PROVIDER=mock
```

`AI_PROVIDER=mock` works with no API key. Put `anthropic` or `openai` and a key to use a real model.

## 4. Run it

Press **Ctrl+Shift+P → Tasks: Run Task** and run these in order:

1. **Install everything**
2. **Seed database**
3. **Start CodeArena (API + web)**

Open http://localhost:3000.

## Other tasks

- **Run tests**: the 22 unit tests for the models and the judge
- **Run profiler experiment**: reproduces Table I of the paper
- **Run and Debug** panel → **Debug API** to set breakpoints in the server

## Folder map

| Folder | What is inside |
| --- | --- |
| `apps/web` | Next.js web app: pages, editor, X-Ray scorecard, Quick Fire |
| `services/api` | Express API, AI interviewer, the four models in `src/ml` |
| `services/runner` | Go sandbox runner (Docker) for self-hosting |
| `docs` | Deployment and how-it-works guides |
| `.github/workflows` | CI and the keep-awake ping |
