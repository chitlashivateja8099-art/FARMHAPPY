# HappyFarm (Free-Tier Architecture)

**Direct From Verified Farms to Your Home** — an AI-powered agricultural marketplace engineered to operate using **free services and free-tier allowances only** (no Twilio, no paid WhatsApp Business, no paid subscriptions).

HappyFarm has **two main portals**:
- **Farmer Portal** (`#1B5E20` Deep Forest Green & `#F59E0B` Harvest Gold)
- **Buyer Portal** (`#0F4C81` Royal Ocean Blue & `#0EA5E9` Sky Cyan)

---

## Free-Tier Stack & Limitations

| Feature | Provider / Service | Free-Tier Usage & Fallback |
| --- | --- | --- |
| **Database, Auth, Storage, Realtime** | **Supabase** (`https://qjhejcbzuoeqreajmdvk.supabase.co`) | PostgreSQL (12 tables + RLS), Auth, Storage (`produce-images`, `farm-photos`), Realtime chat & products. Falls back to local preview when unconfigured. |
| **Multilingual Chat, STT, TTS, Translation & Product Info** | **Sarvam AI** (`sarvam-105b`, `saaras:v4`, `bulbul:v4-flash`, `mayura:v1`) | Uses free credits for Farmer/Buyer chatbot, Telugu/Hindi/English voice input & playback, translation, and feedback summarization. Handles quota/key errors clearly with browser Web Speech TTS fallback. |
| **Crop Image Grading** | **Gemini Vision** (`@google/genai` free allowance) | Evaluates Cotton, grains, pulses, fruits, vegetables, spices & leafy greens. Never fabricates quality scores when key/quota is unavailable. |
| **Post-Delivery Feedback** | **Free In-App AI Voice Feedback** (No Telephone Calls) | After delivery, buyers see an in-app prompt to speak (or type) answers to 7 freshness/quality/packaging/delivery questions in English, Hindi, or Telugu. Transcripts & summaries save to Supabase and appear in farmer order history. |
| **Email Notifications** | **Resend** (free allowance) | Sends branded HTML summaries to `chitlashivateja8099@gmail.com`. If quota is exhausted or key is missing, notifications are queued safely with clear status. |
| **AgroTwin 3D Digital Twin** | **HTML5 3D Canvas + Gemini Vision** | Interactive rotatable 3D farm terrain with weather & What-If sliders. |

> **Zero Paid Telephony:** Twilio SDK, Twilio webhooks, automatic outbound phone calls, and paid WhatsApp Business integrations have been completely removed.

---

## Setup Instructions

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Supabase Database
Run [`supabase/migrations/002_align_with_existing_products.sql`](supabase/migrations/002_align_with_existing_products.sql) in the [Supabase SQL Editor](https://supabase.com/dashboard/project/qjhejcbzuoeqreajmdvk/sql/new). It preserves existing `public.products` and `public.listings` tables untouched, enables Row Level Security (RLS), and creates the 11 remaining tables (`profiles`, `farmers`, `buyers`, `orders`, `messages`, `farm_visits`, `agro_twins`, `notifications`, `transaction_logs`, `feedback_calls`, `feedback_responses`) using `product_id uuid references public.products(id)` plus the 3 Storage buckets.

### 3. Configure Root `.env`
Copy `.env.example` to `.env` (or edit the existing `.env`) and add only the keys you have:

```env
# Supabase (Free Tier)
VITE_SUPABASE_URL=https://qjhejcbzuoeqreajmdvk.supabase.co
VITE_SUPABASE_ANON_KEY=
SUPABASE_URL=https://qjhejcbzuoeqreajmdvk.supabase.co
SUPABASE_SERVICE_ROLE_KEY=

# Sarvam AI (Free Credits — https://dashboard.sarvam.ai/)
SARVAM_API_KEY=

# Gemini Vision (Free Allowance — https://aistudio.google.com/api-keys)
GEMINI_API_KEY=
VITE_GEMINI_API_KEY=

# Resend Email (Free Allowance — https://resend.com/)
RESEND_API_KEY=
RESEND_FROM_EMAIL=HappyFarm Alerts <onboarding@resend.dev>
ADMIN_NOTIFICATION_EMAIL=chitlashivateja8099@gmail.com
```

### 4. Run Locally
```bash
npm run dev
```
Open:
- App: `http://localhost:3000`
- Genuine live integration check: `http://localhost:3000/api/system/verify`

### 5. Build for Production
```bash
npm run build
npm run preview
```

---

## Key API Endpoints (`server.ts`)
- `GET /api/system/status` & `GET /api/system/verify` — Genuine live connection & quota readiness checks (no secrets exposed).
- `POST /api/ai/chat` — Sarvam `sarvam-105b` multilingual Farmer/Buyer assistant.
- `POST /api/ai/stt` — Sarvam `saaras:v4` speech recognition (English, Hindi, Telugu).
- `POST /api/ai/tts` — Sarvam `bulbul:v4-flash` voice synthesis.
- `POST /api/ai/translate` — Sarvam `mayura:v1` translation.
- `POST /api/product-intelligence` — Sarvam `sarvam-105b` honest product reference guide.
- `POST /api/evaluate-produce` & `POST /api/analyze-farm` — Gemini Vision (`@google/genai`) crop grading & AgroTwin land analysis.
- `GET /api/feedback/questions` & `POST /api/feedback/voice-session` — Free in-app AI voice feedback workflow.
- `POST /api/orders`, `POST /api/orders/:orderId/deliver`, `POST /api/orders/:orderId/cancel` — Orders, internal 95%/5% split calculation, delivery prompt, and Resend alerts.
