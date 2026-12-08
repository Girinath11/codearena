# Deploy CodeArena for free (no card, no expiry)

Three free services, each signed in with your GitHub account:

| Part | Service | What it runs |
| --- | --- | --- |
| Database | Neon | PostgreSQL |
| Backend | Render | API + live editor (`services/api`) |
| Website | Vercel | Next.js site (`apps/web`) |

Code runs in each user's own browser (Python with Pyodide, JavaScript in a Web Worker), so no
Docker server is needed. The free Render server sleeps after 15 minutes without visitors and takes
about a minute to wake; the site shows a notice while it wakes. Step 5 keeps it awake.

## 1. Neon: the database (3 minutes)

1. Go to **neon.com** → **Sign up** → **Continue with GitHub**.
2. Create a project: name `codearena`, region **AWS Asia Pacific (Singapore)**.
3. On the dashboard, click **Connect**, and copy the **connection string**. It looks like
   `postgresql://...@ep-....neon.tech/neondb?sslmode=require`. Keep it for step 2.

## 2. Render: the backend (5 minutes)

1. Go to **render.com** → **Get Started** → **GitHub**.
2. Click **New +** → **Blueprint** → pick the `codearena` repository → **Connect**.
3. Render reads `render.yaml` and asks for:
   - `DATABASE_URL`: paste the Neon connection string
   - `CORS_ORIGIN`: type `*` for now (we fix it in step 4)
   - leave `ANTHROPIC_API_KEY` and `COORDINATOR_EMAILS` empty for now
4. Click **Apply**. The first build takes about 5 minutes.
5. Copy your backend address from the service page, e.g. `https://codearena-api.onrender.com`.
   Open `https://codearena-api.onrender.com/api/health` in Chrome: it should say `{"ok":true}`.

## 3. Vercel: the website (5 minutes)

1. Go to **vercel.com** → **Sign Up** → **Continue with GitHub** (Hobby plan).
2. **Add New → Project** → import `codearena`.
3. **Root Directory**: click Edit and choose `apps/web`.
4. **Environment Variables**: add two:
   - `NEXT_PUBLIC_API_URL` = your Render address (no slash at the end)
   - `NEXT_PUBLIC_COLLAB_URL` = the same address with `wss://` instead of `https://`, plus `/collab`,
     e.g. `wss://codearena-api.onrender.com/collab`
5. Click **Deploy**. When it finishes, copy your site address, e.g. `https://codearena-xyz.vercel.app`.

## 4. Connect them

In Render → your service → **Environment**, set `CORS_ORIGIN` to your Vercel address
(e.g. `https://codearena-xyz.vercel.app`) and save. Render restarts by itself.

Open the Vercel address in Chrome, sign up, and bookmark it.

## 5. Optional: keep the backend awake

In GitHub → the `codearena` repository → **Settings → Secrets and variables → Actions → Variables →
New repository variable**: name `API_URL`, value your Render address. The `Keep awake` workflow
then pings it every 14 minutes. One always-on service fits in Render's 750 free hours a month.

## 6. Optional: the real AI interviewer

Get a key at console.anthropic.com (this one needs credit). In Render → Environment, set
`AI_PROVIDER` to `anthropic` and `ANTHROPIC_API_KEY` to your key. Without it, the interviewer
uses built-in rule-based replies and everything else works.

## Updating

Every push to GitHub redeploys Render and Vercel automatically.

## Free mode vs full server

| | Free mode (this guide) | Full server (`docs/DEPLOY.md`) |
| --- | --- | --- |
| Cost | Free | A server |
| Languages | Python, JavaScript | Python, JavaScript, C++, Java |
| Where code runs | The user's browser | Docker sandboxes on the server |
| Hidden tests | Inputs reach the browser; expected outputs stay on the server | Fully hidden |
| Timing for Big-O and the race | Measured in the user's browser | Measured on the server |
