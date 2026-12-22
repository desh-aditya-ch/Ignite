# TerraGuard AI (IGNITE 2026 · PS4)

TerraGuard AI is a multi-agent decision-support tool for floods. It combines Sentinel-1 radar flood mapping, WorldPop population, OpenStreetMap infrastructure and field reports into two human worklists:
- **response review**: zones where the response should be reviewed now;
- **verify first**: zones to check before acting.

Every score shows its interval when data is unknown. Every outbound call or message waits for an operator's explicit approval.

## Stack
- **Frontend:** Next.js 16, React 19, Tailwind 4, Three.js (react-three-fiber), GSAP, Leaflet, lucide icons, Outfit font.
- **Backend:** Flask and local MongoDB.
- **Agents:** an orchestrator with seven specialists (hazard, exposure, reports, ranking, verification, evaluation, briefing), running on Groq LLMs. Two API keys are rotated when one hits its rate limit.
- **Hallucination guards:** a fact checker, an audit that flags numbers not found in tool results, required tool calls per agent, a completeness guard and a life-safety guard.
- **Integrations:**
  - ElevenLabs + Twilio for verification calls, through the "TerraGuard Verifier" agent;
  - Twilio WhatsApp for sending the brief;
  - Sarvam for translation (Telugu).

## Pages
- `/`: overview, scenarios, the agents, the scoring formula and data sources.
- `/console?scenario=vijayawada_2024`: the operator console. It has a live map, worklists, an agent timeline, reports, verification calls, evaluation, the brief and a copilot.
- `/privacy` and `/terms`.

The map uses Esri Dark Gray Canvas with World Hillshade Dark. Above that sit the Sentinel-1 water-change overlay and a priority surface interpolated from the zone scores, with contour lines every 8 points. The colour scale is absolute (0 to 100), not stretched to the data.

## Run locally
```bash
# backend (Python 3.11, MongoDB on localhost:27017)
cd backend
python -m venv .venv && .venv/Scripts/pip install -r requirements.txt
cp .env.example .env        # fill in your own keys
.venv/Scripts/python -m app.server          # http://127.0.0.1:5000

# frontend
cd frontend
npm install
echo NEXT_PUBLIC_API_BASE=http://127.0.0.1:5000/api > .env.local
npm run dev -- -p 3000                       # http://localhost:3000
```
Live calls and WhatsApp stay off unless `LIVE_ACTIONS_ENABLED=true` is set in `backend/.env`. `FRONTEND_ORIGIN` in `backend/.env` must include `http://localhost:3000` for CORS.

## Tests
```bash
cd backend
.venv/Scripts/python scripts/test_scoring.py         # deterministic scoring, Spearman, pixel metrics
.venv/Scripts/python scripts/test_pipeline.py        # full deterministic pipeline (Vijayawada)
.venv/Scripts/python scripts/test_agents.py vizag_demo --fresh   # multi-agent run (uses Groq)
```

## Data and attribution
- Copernicus Sentinel-1/-2 imagery, via Microsoft Planetary Computer and Earth Search.
- WorldPop 2024 constrained population, 1 km, R2025A (CC BY 4.0).
- © OpenStreetMap contributors (ODbL).
- Basemap and hillshade tiles: Esri, HERE, Garmin, USGS.
- MHA situation report, 08-09-2024.

The Vizag scenario is synthetic. The prepared Vijayawada field reports are labelled as demo reports. Decision support only: this is not an official flood map.
