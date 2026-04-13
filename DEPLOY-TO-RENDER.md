# Deploy to Render

This package is ready for Render.

## 1) Put the files in GitHub
Create a new GitHub repository and upload **everything in this folder** to the repo root.

## 2) Deploy on Render

### Recommended
Use **New → Blueprint** and keep `render.yaml` in the repo.

### If you want to enter settings manually
Choose **New → Web Service** and use:

- Runtime: `Node`
- Build Command: `npm install`
- Start Command: `npm start`
- Health Check Path: `/api/health`

Environment variables:

- `APP_BASE_URL=https://your-service-name.onrender.com`
- `SESSION_SECRET=` any long random value
- `DATA_DIR=/var/data`

Persistent disk:

- Mount path: `/var/data`
- Size: `5 GB`

## 3) Test the deployed app
After the first deploy, test:

- `/api/health`
- `/p/kingdom-clairity-living-austin`

## 4) Add the custom domain
In Render, add:

- `www.kingdomclairityliving.com`

Then update DNS at your domain provider.

Typical DNS pattern:

- `www` -> CNAME -> your Render `onrender.com` hostname
- root/apex domain -> ALIAS/ANAME to the same Render hostname, or an A record if your provider requires that

## 5) Update APP_BASE_URL
Once the custom domain is working, set:

```text
APP_BASE_URL=https://www.kingdomclairityliving.com
```

## Notes
- `render.yaml` is the recommended paid/persistent setup.
- `render-free.yaml` is only for temporary previewing because local file changes are not persistent there.
- The app will auto-seed the JSON database to the Render disk if the disk starts empty.
