# Website Creation for Profit

Render-ready package for **Kingdom Clairity Living, LLC**.

This package includes the full Node app, the branded landing-page data, and the files needed to deploy it on Render.

## Quick start (local)

```bash
node server.js
```

Open:

```text
http://localhost:8080/p/kingdom-clairity-living-austin
```

You can also test the custom local host route:

```text
http://kingdomclairityliving.localhost:8080/
```

## Quick start (Render)

### Option A — easiest
1. Upload **all files in this folder** to a new GitHub repository.
2. In Render, choose **New → Blueprint**.
3. Connect the repo.
4. Keep `render.yaml` in the repo root.
5. When Render asks for `APP_BASE_URL`, use your temporary Render URL first, for example:
   - `https://your-service-name.onrender.com`
6. After the app is live, add your custom domain:
   - `www.kingdomclairityliving.com`
7. Update `APP_BASE_URL` in Render to:
   - `https://www.kingdomclairityliving.com`

### Option B — manual Web Service
Use these Render settings:

- Runtime: `Node`
- Build Command: `npm install`
- Start Command: `npm start`
- Health Check Path: `/api/health`

Recommended environment variables:

- `APP_BASE_URL=https://your-service-name.onrender.com`
- `SESSION_SECRET=` any long random value
- `DATA_DIR=/var/data`

Recommended disk:

- Mount path: `/var/data`
- Size: `5 GB`

## Important routes

- Public page: `/p/kingdom-clairity-living-austin`
- Health check: `/api/health`
- App workspace: `/app.html`

## Included files

- `server.js`
- `package.json`
- `render.yaml`
- `render-free.yaml`
- `DEPLOY-TO-RENDER.md`
- `.env.example`
- `public/`
- `data/db.json`
- `supabase/schema.sql`

## Notes

- This app uses a local JSON database by default.
- On Render, use a persistent disk if you want leads and saved changes to survive redeploys.
- The root of `www.kingdomclairityliving.com` will serve the branded public page once the custom domain is connected.
