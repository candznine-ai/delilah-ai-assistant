# Deploying DELILAH AI Assistant for Free ($0/month)

Your project is pre-configured with `Dockerfile`, `render.yaml`, and live **Supabase Cloud Sync** (`eu-west-3` Paris).

## 1. Upload to a Private GitHub Repository
- Go to https://github.com/new and create a **Private** repository named `delilah-ai-assistant`.
- Upload/push the contents of `C:\Users\ACC\.gemini\antigravity\scratch\delilah-ai-assistant` (note: `.gitignore` automatically keeps `.env`, `delilah.db`, `memories.json`, and `character_config.json` private and out of GitHub).

## 2. Deploy on Render (Free Tier — No Credit Card Needed)
1. Go to https://render.com and sign in with GitHub.
2. Click **New + → Blueprint** (or **New + → Web Service**) and select your `delilah-ai-assistant` repository.
3. Confirm settings (auto-filled by `render.yaml`):
   - **Runtime:** Docker
   - **Region:** Frankfurt (closest to Libreville, Gabon & your Paris Supabase DB)
   - **Plan:** Free ($0/month)
4. Paste these Environment Variables from your local `.env`:
   - `GEMINI_API_KEY`
   - `ADMIN_PIN` *(choose your own private PIN before going public!)*
   - `SUPABASE_URL` = `https://egwlsflblokswodlbsnb.supabase.co`
   - `SUPABASE_SERVICE_ROLE_KEY` = *(your `sb_secret_...` key from `.env`)*
   - *(Optional for Open-Weights Pipeline: `GROQ_API_KEY`, `ELEVENLABS_API_KEY`)*
5. Click **Apply / Deploy** (first Docker build takes ~3 minutes).

## 3. Install on Your iPhone (iOS Safari)
1. Open your permanent `https://delilah-ai-assistant.onrender.com` URL in **Safari** on your iPhone.
2. Tap the **Share** button → **Add to Home Screen**.
3. Unlock Admin Mode with your PIN — all 17 memories & your conversation history automatically hydrate from Supabase!
