# Deploying CodeArena (no coding needed)

## Fastest way: one command on an Oracle Cloud free server

1. Create an **Always Free** Ubuntu 24.04 instance (shape `VM.Standard.A1.Flex`, 4 OCPU, 24 GB). Save the SSH key.
2. In the instance's **Virtual Cloud Network → Security List**, add ingress rules for TCP ports **80** and **443** from `0.0.0.0/0`.
3. Connect: `ssh -i your-key.key ubuntu@SERVER-IP`
4. Paste:

```bash
curl -fsSL https://raw.githubusercontent.com/Girinath11/codearena/main/setup-server.sh | sudo bash
```

The script sets everything up and prints your address, `https://SERVER-IP.sslip.io`. Bookmark it in Chrome.
To turn on the real AI interviewer, put `sudo ANTHROPIC_API_KEY=your-key` before `bash` in the same command.

The rest of this guide is the manual way, and works on any server.

You need four things: the code on GitHub, a Linux server, a web address, and an AI key.
It takes about 45 minutes the first time.

## 1. Put the code on GitHub

1. Make a free account at github.com.
2. Click **New repository**, name it `codearena`, choose **Private** for now, click **Create**.
3. On the new page, click **uploading an existing file** and drag in everything from the `codearena` folder
   (not the `node_modules` folders, if any). Click **Commit changes**.
   The `.github` folder is hidden on most computers. If the **Actions** tab stays empty, upload
   `.github/workflows/ci.yml` separately: **Add file → Create new file**, name it `.github/workflows/ci.yml`,
   and paste in its contents.
4. Open the **Actions** tab. The CI pipeline runs all the tests automatically. A green tick means it all passed.
   Put that tick in your README screenshot.

## 2. Get a server

Any Ubuntu 24.04 server with **at least 2 CPUs and 4 GB RAM** works. Options:

- **Oracle Cloud "Always Free"**: an ARM server with up to 4 CPUs and 24 GB RAM, free. Best value; sign-up needs a card for verification.
- **AWS EC2** (`t3.medium`) or **DigitalOcean** (4 GB droplet): simple, paid monthly. Check current prices on their sites.

When you create it:
- Choose **Ubuntu 24.04**.
- Open ports **22** (SSH), **80** and **443** (web) in the firewall / security group.
- Download the SSH key file it gives you.

## 3. Get a web address

- **Free option:** use `YOUR-SERVER-IP.sslip.io`. For server IP `13.234.10.5`, your address is
  `13.234.10.5.sslip.io`. It works immediately, with HTTPS.
- **Own domain** (looks better on a resume): buy one, then add an **A record** pointing to the server IP.

## 4. Get an AI key

Make an account at **console.anthropic.com**, add a little credit, and create an API key.
(Or use OpenAI: set `AI_PROVIDER=openai` and `OPENAI_API_KEY`.) Without a key, set `AI_PROVIDER=mock`:
everything works, and the interviewer gives simple rule-based replies.

## 5. Install it

Connect to the server (Windows: use the built-in `ssh` in PowerShell):

```bash
ssh -i your-key.pem ubuntu@YOUR-SERVER-IP
```

Then paste these, one at a time:

```bash
git clone https://github.com/YOUR-GITHUB-NAME/codearena.git
cd codearena
cp .env.example .env
nano .env
```

In the editor, fill in:
- `DOMAIN=` your address from step 3
- `POSTGRES_PASSWORD=` and `JWT_SECRET=`: run `openssl rand -hex 32` twice in another window and paste the results
- `ANTHROPIC_API_KEY=` your key
- `COORDINATOR_EMAILS=` the email of the placement-cell person (or yours, to demo the dashboard)

Save with `Ctrl+O`, `Enter`, `Ctrl+X`. Then:

```bash
sudo ./deploy.sh
```

The first build takes 10–15 minutes. Then open `https://YOUR-ADDRESS`.

## Everyday commands

| Task | Command |
| --- | --- |
| See logs | `sudo docker compose logs -f` |
| Restart | `sudo docker compose restart` |
| Update after changes on GitHub | `git pull && sudo ./deploy.sh` |
| Stop everything | `sudo docker compose down` |
| Back up the database | `sudo docker compose exec postgres pg_dump -U codearena codearena > backup.sql` |
| Runner speed numbers | `sudo docker compose exec runner wget -qO- localhost:9100/metrics` |

## If something goes wrong

- **Site doesn't load:** check ports 80/443 are open, and the domain points to the server IP.
- **Run button spins forever:** `sudo docker compose logs runner`. Usually the sandbox images weren't built:
  run `sudo ./runner-images/build.sh`.
- **AI gives simple replies:** the key is missing or wrong in `.env`, or `AI_PROVIDER` is `mock`.
  Fix `.env`, then `sudo docker compose up -d`.

Paste any error into a chat with Claude and ask for help.
