# HappyFarm

**Direct From Verified Farms to Your Home** — an agricultural marketplace connecting Aadhaar-verified Indian farmers directly with buyers, featuring Gemini Vision AI crop grading, **AgroTwin 3D Digital Twin** land visualization and prediction, verified farm visit bookings, real-time messaging, and a stealth CEO Command Center.

---

## Key Features

### Distinct Color-Coded Portals
- **Farmer Portal (`#1B5E20` Deep Forest Green & `#F59E0B` Harvest Gold)**
  1. **Sell Harvest** — Capture via live camera, rear phone camera, QR phone capture relay, or gallery upload. Runs Gemini Vision AI quality grading, applies a tamper-evident HappyFarm email/timestamp watermark *after* AI inspection, and publishes verified listings.
  2. **AgroTwin 3D Farm & Prediction** — Upload a field/soil photo with optional soil metrics (Soil Type, pH, N-P-K, Acreage) to receive zone-by-zone health verdicts, top 3 profitable crop predictions, and an interactive, rotatable **3D Digital Twin** terrain model with weather simulation (`Sunny`, `Golden`, `Cloudy`, `Rain`) and real-time **What-If** Water & Fertilizer sliders. Saved to Firestore `agro_twins`.
  3. **Farm Visit Requests** — Review buyer visit bookings and **Approve** or **Reschedule** with date and note updates.
  4. **Buyer Chats & Orders** — Reply to buyer inquiries and view confirmed orders.
- **Buyer Portal (`#0F4C81` Royal Ocean Blue & `#0EA5E9` Sky Cyan)**
  1. **Fresh Marketplace** — Browse live verified listings across Vegetables, Fruits, Leafy Greens, Spices/Roots, Grains, **Cash Crop / Cotton**, and **Pulse / Legume** with AI quality scores, fair ₹/kg price comparisons, and inspection breakdowns.
  2. **Book a Farm Visit** — Browse verified farms by AgroTwin Health Score, location, and crops grown; schedule visits (`Morning` / `Evening`) for *Inspect Crops*, *Direct Bulk Purchase*, or *Family Farm Tour*. Saved to Firestore `farm_visits`.
  3. **My Orders & Chats** — Track confirmed UPI orders and resume direct chats with farmers.

### AI Quality Grading (All Crops & Vercel-Ready)
- **Canvas Compression:** Photos are resized on an HTML5 `<canvas>` to max width `800px` and JPEG quality `0.75` (~100KB) before calling Gemini Vision.
- **Safe JSON Parsing:** All API requests read `await response.text()` and check `!response.ok` before `JSON.parse()` so plain-text/HTML server errors (such as Vercel 404 pages) never crash the UI.
- **Client-Side Gemini Fallback:** Calls `/api/evaluate-produce` (and `/api/analyze-farm`) first, then automatically falls back to direct browser Gemini Vision REST calls using `import.meta.env.VITE_GEMINI_API_KEY` or the Gemini API Key configured in CEO Settings.
- **All-Crop Evaluation:** Grades cash crops (e.g., **Cotton / Kapas**), grains, pulses/legumes, fruits, vegetables, leafy greens, and spices — assessing cleanliness/fiber quality, moisture & mold absence, quality grade (Grade A/B/C), and realistic Indian mandi/retail price per kg in ₹.

### Security, Payments & Sync
- **Aadhaar Privacy:** 12-digit Aadhaar numbers are immediately masked (`XXXX-XXXX-1234`) and SHA-256 hashed; raw numbers are never stored.
- **Hidden 95% / 5% Split Calculation:** Buyers see a single clean checkout total while HappyFarm silently computes the internal 95% Farmer / 5% Platform revenue split for CEO reporting.
- **Firebase Sync + Local Fallback:** Syncs `farmers`, `buyers`, `listings`, `orders`, `messages`, `agro_twins`, `farm_visits`, `admin_notifications`, and `mail` with Firestore and falls back cleanly to local storage when running without Google sign-in.

### Stealth CEO Command Center
- Hidden from public navigation and accessible via:
  - CEO email login (`chitlashivateja8099@gmail.com`)
  - URL parameter `?ceo=true`
  - Keyboard shortcut `Ctrl+Shift+E` (`Cmd+Shift+E` on macOS)
  - 5 rapid clicks on the **HappyFarm** header logo + CEO PIN (defaults to `8099`, configurable via `CEO_PIN`)
- Includes:
  - **Live Farmer–Buyer Messages** real-time feed from Firestore `messages` formatted for mobile screens
  - **Orders & Payouts** internal 95% / 5% revenue ledger & CEO UPI setup
  - **Farm Visits** tracker, **Farmers** / **Buyers** management, **Timeline**, and **Email Dispatch Log**
  - **Mobile Alerts & AI Key Config**: EmailJS credentials, CEO Mobile Number, optional Twilio/WhatsApp webhook URL, Browser Push Notifications toggle, and browser-side Gemini Vision API Key override.

---

## Tech Stack

- **Frontend:** React 19, Vite 8, TypeScript, Tailwind CSS v4, Lucide Icons, QRCode
- **3D Visualization:** Interactive HTML5 3D Canvas engine (`AgroTwin3DCanvas.tsx`) with orbit controls, animated swaying crop rows, drip irrigation pulses, and weather simulation
- **Backend (Local / Node):** Express 4, `tsx`, `@google/genai` (`server.ts`)
- **Cloud & Auth:** Firebase Auth, Cloud Firestore, Firebase Storage
- **Notifications:** EmailJS, Browser Notification API, optional Twilio/WhatsApp webhook, Firestore `mail` queue

---

## Getting Started

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your values:

```env
# Server-side Gemini API key (used by server.ts /api/* endpoints)
GEMINI_API_KEY="your_gemini_api_key"

# Client-side Gemini API key (fallback for static Vercel deployments without /api/*)
VITE_GEMINI_API_KEY="your_gemini_api_key"

# Optional deployed app URL
APP_URL="http://localhost:3000"

# Optional CEO PIN override (defaults to 8099 when unset)
CEO_PIN=
```

### 3. Run Locally
```bash
npm run dev
```
Open:
- Marketplace & Portals: `http://localhost:3000`
- Stealth CEO Command Center: `http://localhost:3000/?ceo=true`

### 4. Build for Production
```bash
npm run build
npm run preview
```

---

## Deploying to Vercel

1. Push the repository to GitHub and import it into Vercel.
2. Build Command: `npm run build` · Output Directory: `dist`.
3. Add `VITE_GEMINI_API_KEY` in **Vercel Project Settings → Environment Variables** (or enter your Gemini API Key directly inside the CEO Command Center / Settings modal).
4. Deploy — HappyFarm will automatically compress images client-side, safely parse API responses, and fall back to browser Gemini Vision calls when `/api/*` endpoints aren't deployed.

---

## Project Structure

```text
├── server.ts                         # Express server + Gemini API endpoints + QR capture relay
├── firestore.rules                   # Firestore security rules (incl. agro_twins & farm_visits)
├── package.json
├── vite.config.ts
└── src/
    ├── App.tsx                       # App state, Firestore sync, stealth CEO triggers, hidden split
    ├── types.ts                      # Shared TypeScript interfaces & enums
    ├── data/
    │   └── initialListings.ts        # Seed farmers, buyers, listings, AgroTwins & farm visits
    ├── services/
    │   ├── geminiService.ts          # Safe JSON parsing, /api fallback, all-crop & AgroTwin AI
    │   ├── emailService.ts           # EmailJS, Browser Push, Twilio/WhatsApp webhook & Firestore mail
    │   ├── firebaseClient.ts         # Firebase initialization, Auth, Storage & error handling
    │   └── paymentService.ts         # CEO UPI configuration storage
    ├── utils/
    │   └── security.ts               # Image compression, safe JSON parser, Aadhaar mask/hash, watermark
    └── components/
        ├── Header.tsx                # Theme-aware navbar & 5-click logo CEO trigger
        ├── FarmerMode.tsx            # Forest Green/Amber portal with 4 sub-tabs
        ├── CustomerMode.tsx          # Royal Blue/Cyan portal with 3 sub-tabs
        ├── AgroTwinPanel.tsx         # Field upload, soil inputs, AI verdict & crop predictions
        ├── AgroTwin3DCanvas.tsx      # Interactive 3D Digital Twin terrain & weather simulator
        ├── FarmVisitTab.tsx          # Buyer verified farm browser & visit booking form
        ├── CeoCommandCenter.tsx      # Stealth dashboard, live message feed & alert config
        ├── CeoPinModal.tsx           # PIN gate with static-deploy fallback
        ├── ChatDrawer.tsx            # Direct Buyer–Farmer messaging drawer
        ├── ReserveModal.tsx          # UPI checkout & QR modal
        ├── OrdersDrawer.tsx          # Order history drawer
        ├── MobileCaptureView.tsx     # Phone rear-camera capture relay screen
        ├── SettingsModal.tsx         # Firebase, Gemini API Key & EmailJS config modal
        ├── ProduceImage.tsx          # Resilient image component with fallback
        └── ErrorBoundary.tsx         # React error boundary
```

---

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the local Express + Vite dev server on port `3000` |
| `npm run build` | Build the production bundle into `dist/` |
| `npm run preview` | Preview the built `dist/` bundle locally |
| `npm run lint` | Run TypeScript type checking (`tsc --noEmit`) |
| `npm run clean` | Remove `dist` and compiled server output |

---

## Notes
- For live Firestore & Storage syncing, sign in with Google via the CEO Settings modal. Security rules live in `firestore.rules`.
- For production automated 95%/5% split bank settlements, plug the calculated internal split payload in `App.tsx` into **Razorpay Route** or **Cashfree Easy Split**.
