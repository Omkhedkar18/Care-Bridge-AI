# CareBridge AI

CareBridge AI is a privacy-minded healthcare coordination app for patients and clinic administrators. It organizes appointments, reminders, trusted contacts, reports, and care information. It does not diagnose, prescribe, guarantee emergency response, or replace a licensed clinician.

## Requirements

- Node.js 20 or newer and npm
- MongoDB 6+ reachable locally or by Atlas
- Internet access for `npm install`; optional internet access for the OpenStreetMap Overpass lookup

## Run locally

1. Start MongoDB locally, or create an Atlas database.
2. Copy `server/.env.example` to `server/.env` and set `MONGODB_URI` and a random `JWT_SECRET` (at least 32 characters).
3. From this directory, install dependencies and start both servers:

   ```powershell
   npm install
   npm --prefix server install
   npm --prefix client install
   npm run dev
   ```

4. Open [http://localhost:5173](http://localhost:5173). The REST API runs on port 4000.

`npm run build` creates the client production bundle. `npm test` runs backend unit tests. `npm --prefix server start` starts the API in production mode; provide a production-ready `CLIENT_ORIGIN`, secure cookie setting, MongoDB, and a reverse proxy that serves the client build and forwards `/api`.

The API refuses to start when MongoDB cannot be reached. `GET /api/health` reports `database: connected` only after a successful connection. It does not seed demo data. Registration creates real accounts in the configured database; do not use real patient data in development.

## Accounts and workflows

- Register as **Patient / family** for the care dashboard, appointment requests, reports, reminders, family contacts, nearby listings, assistant, and SOS.
- Register as **Doctor / clinic administrator** to create a clinic workspace, edit the clinic profile, and manage appointment requests scoped to that clinic.
- Clinic profiles default to **unverified** and must be manually verified outside this MVP. Registration cannot elevate the account to a verified provider.
- Appointment requests remain **pending** until a clinic confirms them. Slot uniqueness is enforced by a MongoDB unique partial index for active pending/confirmed slots. Clinics can set availability windows and patients can retrieve available slots by date.
- Reports are written to `server/private-uploads` by default and are only served through ownership-checked authenticated downloads. Back up and protect this private directory in development; use a private object-storage adapter before production.
- Nearby healthcare search supports radius selection, nearest-first Haversine distance sorting, duplicate removal, facility classification, public phone/opening-hour tags, and an optional Leaflet/OpenStreetMap map view.
- Direct clinic-patient conversations are account-scoped and support stored history, read timestamps, HTTP/Socket.IO delivery, typing events, and membership checks. Browser UI polling supplements real-time delivery.
- Emergency calling links open the device dialer; the app does not dispatch or monitor emergencies. The SOS shortcut uses 112 for India; confirm local emergency services if outside India.

## Environment variables

| Variable | Purpose |
| --- | --- |
| `PORT` | API port (default `4000`) |
| `NODE_ENV` | Set `production` for production cookie behavior |
| `CLIENT_ORIGIN` | Allowed browser origin (default `http://localhost:5173`) |
| `MONGODB_URI` | MongoDB connection string; required |
| `JWT_SECRET` | Random signing secret; required |
| `COOKIE_SECURE` | Set `true` behind HTTPS in production |
| `UPLOAD_DIR` | Private local report storage directory |
| `MAX_UPLOAD_MB` | Maximum report size (default `10`) |
| `OPENAI_API_KEY` | Optional OpenAI-compatible API key; omitted means safe fallback responses |
| `OPENAI_BASE_URL` | Optional compatible `/v1` API base URL |
| `OPENAI_MODEL` | Optional model name |
| `GEMINI_API_KEY` | Optional Gemini API key, stored server-side only |
| `GEMINI_MODEL` | Gemini model (default `gemini-3.5-flash-lite`) |
| `AI_PROVIDER` | Optional explicit provider selection: `openai` or `gemini`; blank selects an available key |
| `OVERPASS_URL` | Optional Overpass endpoint for OpenStreetMap facility search |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD` | Reserved for outbound email provider integration; outbound email is not wired in this MVP |
| `SMS_PROVIDER_URL` | Reserved for SMS provider integration; outbound SMS is not wired in this MVP |

No API key or production credential is included in this repository. To enable general AI replies, add either `GEMINI_API_KEY` or `OPENAI_API_KEY` to `server/.env`; keys stay on the server and are never exposed to the browser. Set `AI_PROVIDER=gemini` or `AI_PROVIDER=openai` to choose explicitly, or leave it blank to select whichever configured key is available. Gemini uses `GEMINI_MODEL` (default `gemini-3.5-flash-lite`); OpenAI uses `OPENAI_MODEL` and optional `OPENAI_BASE_URL`. Restart the API after changing its environment. Without a key, the assistant clearly reports that AI is offline rather than pretending its fixed fallback can answer general questions.

The assistant can answer general questions and use a bounded set of typed read tools for care information when relevant. A requested write is returned as a proposal and requires a separate confirmation before the backend saves it. The server validates tool arguments, scopes records to the signed-in account, limits tool loops, and audits confirmed writes; the model cannot supply an authoritative user ID or arbitrary database query. When configured, the assistant sends the user's message, recent chat history, and any requested care lookup data to the selected AI provider. The chat UI discloses this; users should avoid entering names, IDs, or other sensitive details.

## Privacy and production readiness

Authentication uses an eight-hour HttpOnly, same-site cookie, password hashing, request validation, rate limits, security headers, and owner/clinic-scoped reads. Configure HTTPS and `COOKIE_SECURE=true` for production. Account deactivation is a soft disable; it does not yet implement full record erasure. Conversation history expires after 30 days. Browser geolocation is requested only on the nearby-care screen, then coordinates are sent to Overpass. Report uploads validate size, declared MIME type, and basic file signatures.

This is not reviewed for legal or regulatory compliance and is not approved for real patient records. Before production use, complete a security and privacy review, encryption at rest and in transit, secrets management, protected backups, incident response, retention/erasure policy, private object-storage integration, clinic verification process, consent review, notification provider integration, and review of applicable Indian privacy and healthcare requirements. Audit metadata excludes message bodies, passwords, tokens, and report contents.

## Tests and limitations

The built-in Node test suite covers input schema normalization and tool argument validation. `npm --prefix server run smoke` exercises the live API against MongoDB and removes its temporary accounts and files afterward. Automated browser tests, OCR, push-notification scheduling, outbound email/SMS, clinic verification administration, and a visual map remain future work. No real patient data or seeded demo accounts are included.
