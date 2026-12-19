# TripMate.AI

AI trip planner for India. Plan by budget, days, group size and interests, and get a day-by-day itinerary, a cost breakdown, restaurant and stay ideas, route options, a map, a news-based safety summary and a chat guide.

Live site: https://travellin-go.vercel.app/

## How it works

- **Frontend:** plain HTML, CSS and JavaScript (`index.html`, `style.css`, `script.js`). No build step.
- **Backend:** one FastAPI app in `api/index.py`, run as a Vercel Python function.
- **AI:** Google Gemini (`gemini-2.5-flash`) writes the plan. **Search:** Tavily (basic depth) supplies web and news context.
- **Maps:** Leaflet with OpenStreetMap tiles, OpenStreetMap Nominatim for place lookup and the OSRM demo server for road distance. No API key is needed.
- No database and no accounts.

## Honest data

Every price and rating the AI writes is an **estimate** and is labelled "Estimate" in the app. Restaurant and hotel names, fares and train details can be wrong, so confirm them on official sites (IRCTC, airlines, booking sites). If the AI service fails, the app shows built-in sample data only for four cities (Nellore, Hyderabad, Bengaluru, Guwahati) and says so. For any other place it shows an error instead of made-up results.

## Environment variables (set in Vercel, never in the repo)

| Name | Purpose | Default |
| --- | --- | --- |
| `GEMINI_API_KEY` | Required. Google AI Studio key | none |
| `TAVILY_API_KEY` | Optional. Without it plans use AI knowledge only | none |
| `ALLOWED_ORIGINS` | Comma-separated sites allowed to call the API from a browser | production URL and localhost |
| `GEMINI_MODEL` | Model name | `gemini-2.5-flash` |
| `DAILY_AI_CALL_CAP` | Gemini calls per day, all features | `200` |
| `MONTHLY_TAVILY_CREDIT_CAP` | Tavily credits per month (free plan has 1,000) | `900` |
| `PER_IP_PLANS_PER_HOUR` | Plans or suggestions per visitor per hour | `8` |
| `PER_IP_CHATS_PER_HOUR` | Chat messages per visitor per hour | `40` |

The caps and limits count in memory, so on serverless hosting they are best-effort and reset when an instance restarts. The free-tier limits of Google and Tavily are the hard stop. Keep billing off on both accounts so that going over a limit gives an error, not a charge.

## Run locally

```
pip install -r requirements.txt
export GEMINI_API_KEY=... TAVILY_API_KEY=...
vercel dev
```

## API

- `GET /api/health` shows whether keys are configured (never the keys).
- `POST /api/suggest` destination ideas from budget, days, group size and interests.
- `POST /api/plan` full plan for one destination.
- `POST /api/chat` the travel guide.
