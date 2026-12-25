# HappyFarm

**Direct From Verified Farms to Your Home** — an AI-powered agricultural marketplace built on **Supabase PostgreSQL, Auth, Storage, and Realtime**, featuring Gemini Vision crop grading, **AgroTwin 3D Digital Twin** land visualization, advanced **AI Product Intelligence**, verified farm visits, automated **Resend email notifications**, and the **HappyFarm Voice Assistant** (Twilio Programmable Voice post-delivery feedback agent).

HappyFarm has **two main portals**:
- **Farmer Portal** (`#1B5E20` Deep Forest Green & `#F59E0B` Harvest Gold)
- **Buyer Portal** (`#0F4C81` Royal Ocean Blue & `#0EA5E9` Sky Cyan)

---

## Core Capabilities

### 1. Farmer Portal
1. **Sell Harvest** — Capture produce via live camera, rear phone camera, QR mobile relay, or gallery upload. Compresses images client-side (max 800px, JPEG 0.75), grades any crop (Cotton/cash crops, grains, pulses, fruits, vegetables, leafy greens, spices) with Gemini Vision AI, applies a tamper-evident watermark *after* analysis, and uploads to Supabase Storage (`produce-images`).
2. **AgroTwin 3D Farm & Prediction** — Upload a field/soil photo with optional soil inputs (Soil Type, pH, N-P-K, Acreage) to receive zone-by-zone health verdicts, top 3 profitable crop predictions, and a rotatable 3D Digital Twin terrain with weather simulation (`Sunny`, `Golden`, `Cloudy`, `Rain`) and real-time What-If Water & Fertilizer sliders. Saved to `agro_twins`.
3. **Farm Visit Requests** — Approve, Reschedule, or Reject buyer visit requests.
4. **Buyer Chats & Orders** — Reply to buyer inquiries (Supabase Realtime), mark confirmed orders as **Delivered** (automatically triggering the post-sale AI voice feedback call workflow), and view safe structured customer feedback summaries (never exposing private call recordings or unrelated customer data).

### 2. Buyer Portal
1. **Fresh Marketplace** — Browse verified listings with category filters including **Cash Crop / Cotton** and **Pulse / Legume**.
2. **Advanced Product Details Modal** — Click any product card to view:
   - Basic Info: product name, local Indian name, scientific name, harvest date, quantity, traceability ID.
   - AI Product Intelligence (Gemini AI): general nutrition reference, vitamins/minerals, culinary uses, storage temp & guidance, shelf-life, seasonal availability, transport recommendations — strictly labeled as AI estimates without fabricating lab certifications or pesticide-free/organic claims.
   - AI Quality Report: score gauge, Grade A/B/C, inspection points, timestamp.
   - Price Intelligence: interactive range chart comparing farmer price vs AI-estimated market range and bulk discount note.
3. **Book a Farm Visit** — Browse verified farms by AgroTwin Health Score and schedule visits (`Morning` / `Evening`).
4. **My Orders & Chats** — Track order/payment status, chat directly via Supabase Realtime, opt in/out of AI feedback calls with language preference (`English`, `Hindi`, `Telugu`), and submit in-app feedback.

### 3. Automated Server-Side Email Notifications (`server/emailService.ts`)
- Sends branded HTML emails via **Resend** to `ADMIN_NOTIFICATION_EMAIL` (defaults to `chitlashivateja8099@gmail.com`) for registrations, listings/removals, buyer inquiries, farm visits, orders, internal 95%/5% transaction splits, deliveries, feedback completions, and payment/security alerts.
- Uses the Supabase `notifications` table as a deduplicated queue (`event_key` unique constraint) with delivery status and retry handling (`POST /api/notifications/retry`).
- Automatically redacts passwords, raw Aadhaar numbers, tokens, and payment credentials.

### 4. HappyFarm Voice Assistant (`server/voiceAgentService.ts`)
- Automated outbound post-delivery calls via **Twilio Programmable Voice** in **English, Hindi, and Telugu**.
- Announces AI assistance and asks for **explicit recording consent** before enabling recording.
- Respects opt-out requests and enforces retry limits (`max_attempts = 2`).
- Downloads completed recordings using Twilio Basic Auth, stores them in the **private** `feedback-recordings` Supabase Storage bucket, generates expiring signed URLs (never permanent public URLs), summarizes transcripts with Gemini AI, emails the summary + signed link, and sends SMS/WhatsApp alerts to `NOTIFICATION_MOBILE_NUMBER`.
- **Honest Behavior:** Never simulates fake calls or fake recording URLs when Twilio credentials are missing — records `status = 'awaiting_credentials'` clearly.

### 5. Payment & Revenue Management
- Internal **95% Farmer / 5% HappyFarm** calculation is performed server-side in `POST /api/orders` and logged in `transaction_logs`.
- Automated bank split settlement is clearly marked `pending_manual_settlement` until **Razorpay Route** or **Cashfree Easy Split** is integrated.
- Payment credentials and UPI PINs are never stored.

---

## Supabase Database Setup

1. Create a Supabase project at [supabase.com](https://supabase.com).
2. Run the SQL migration file in **Supabase SQL Editor**:
   - [`supabase/migrations/001_initial_schema.sql`](supabase/migrations/001_initial_schema.sql)
3. This creates all **12 tables** with Row Level Security (RLS), indexes, Realtime publication, and Storage buckets (`produce-images`, `farm-photos`, and private `feedback-recordings`):
   - `profiles`, `farmers`, `buyers`, `products`, `orders`, `messages`, `farm_visits`, `agro_twins`, `notifications`, `transaction_logs`, `feedback_calls`, `feedback_responses`.

---

## Environment Variables

Copy `.env.example` to `.env`:

```env
# Supabase (Frontend public anon key)
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=

# Supabase (Backend SERVER-ONLY — never expose in frontend!)
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=

# Gemini AI
GEMINI_API_KEY=
VITE_GEMINI_API_KEY=

# Public server URL (required for Twilio Voice & Recording webhooks)
APP_URL=http://localhost:3000
PUBLIC_BASE_URL=http://localhost:3000

# Automated Email Notifications (Resend)
RESEND_API_KEY=
RESEND_FROM_EMAIL=HappyFarm Alerts <onboarding@resend.dev>
ADMIN_NOTIFICATION_EMAIL=chitlashivateja8099@gmail.com

# Twilio Programmable Voice & SMS/WhatsApp Alerts (Server-Only)
TWILIO_ACCOUNT_SID=
TWILIO_AUTH_TOKEN=
TWILIO_PHONE_NUMBER=
TWILIO_WHATSAPP_NUMBER=
NOTIFICATION_MOBILE_NUMBER=
```

---

## Running Locally & Deploying

```bash
# 1. Install dependencies
npm install

# 2. Start Express + Vite dev server (http://localhost:3000)
npm run dev

# 3. Build for production
npm run build
npm run preview
```

### Vercel Deployment Notes
- Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_GEMINI_API_KEY` in Vercel Environment Variables.
- Host the Express backend (`server.ts`) on a Node host (Render, Railway, Fly.io, Cloud Run) or convert `/api/*` routes to serverless functions for Twilio Voice webhooks, Resend email dispatch, and server-side `SUPABASE_SERVICE_ROLE_KEY` operations.
- Set `PUBLIC_BASE_URL` to your deployed HTTPS backend URL so Twilio can reach `/api/voice/twiml/*`, `/api/voice/status`, and `/api/voice/recording`.
