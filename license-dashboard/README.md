# 🛡️ Cookie Validator — License Control Dashboard

Centralized hardware-locked (HWID) license management portal for the Cookie Validator desktop application.
Supports **zero-config automatic SQLite** for dead-simple setup, plus optional **100% free Vercel + Neon PostgreSQL** cloud hosting.

---

## Features
- **Key Generator:** Issue keys with customizable durations (`7d`, `30d`, `90d`, `180d`, `1y`, `lifetime`).
- **Hardware-ID (HWID) Device Lock:** Each key binds to the client's physical machine ID (`MachineGuid` on Windows, `IOPlatformUUID` on Mac) on first activation. Prevents key sharing.
- **Device Limit Controls:** Default 1 PC per key (configurable for multi-device clients).
- **Reset Device Button:** Allow a client who changed PCs or reinstalled Windows to re-activate their existing key.
- **Instant Kill Switch:** Remotely revoke any license with one click.
- **Zero-Maintenance Serverless:** Instant <100ms activation response time with automatic SSL and global CDN.

---

## ⚡ Quickest Setup: Local SQLite (Zero Configuration)

If you run the license dashboard on your own PC, local network, or VPS:
You do **not** need to set up any cloud database.
1. Run:
   ```bash
   cd license-dashboard
   npm run dev
   ```
2. The dashboard automatically creates `.data/licenses.sqlite` on first boot.
3. Open `http://localhost:3000/admin`, enter `admin123`, and issue keys immediately!
4. To backup your keys anytime, just copy the `.data/licenses.sqlite` file.

---

## 🚀 How to Deploy to Vercel for Free (Optional Cloud Setup)

### Step 1: Push this repo to GitHub
Push your repository to a private GitHub repo.

### Step 2: Import into Vercel
1. Go to [vercel.com](https://vercel.com) and log in.
2. Click **"Add New..."** → **"Project"**.
3. Select your repository.
4. In **Project Settings**:
   - Set **Root Directory** to: `license-dashboard`
   - Framework Preset: **Nuxt.js** (detected automatically).

### Step 3: Add Free Neon PostgreSQL Database
1. In your Vercel project page, click the **"Storage"** tab at the top.
2. Click **"Create Database"** → choose **"Neon Postgres"** (Free plan).
3. Click **"Connect to Project"**.
   - Vercel will automatically inject the `DATABASE_URL` environment variable for you!

### Step 4: Configure Environment Variables
In Vercel project **Settings** → **Environment Variables**, add:

| Variable | Description | Example |
| :--- | :--- | :--- |
| `ADMIN_PASSWORD` | Password to access the dashboard | `MyStrongAdminPass2026!` |
| `JWT_SECRET` | Secret key for signing activation tokens | `super-secret-random-32-char-string` |
| `DATABASE_URL` | Auto-filled by Vercel Neon Storage | `postgresql://...` |

### Step 5: Deploy!
Click **"Deploy"**. Vercel will build your dashboard in ~45 seconds.
You will get a free production URL:
`https://your-license-portal.vercel.app`

Open `https://your-license-portal.vercel.app` on your phone or laptop, type your `ADMIN_PASSWORD`, and start issuing keys!

---

## Local Development (Without Vercel)

You can run the dashboard locally on your computer:

```bash
cd license-dashboard
npm install
npm run dev
```

*Note: If `DATABASE_URL` is omitted, the dashboard automatically starts in **In-Memory Test Mode** with pre-seeded demo keys so you can test immediately without setting up a local database.*

---

## Public API Endpoints (Used by Desktop App)

### 1. Activate License
`POST /api/license/activate`
```json
{
  "key": "CK-PRO-XXXX-XXXX-XXXX",
  "hwid": "WIN-7C9E-4B2A-8F19"
}
```

### 2. Verify Heartbeat
`POST /api/license/verify`
```json
{
  "key": "CK-PRO-XXXX-XXXX-XXXX",
  "hwid": "WIN-7C9E-4B2A-8F19"
}
```
