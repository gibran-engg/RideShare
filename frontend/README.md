# RideShare web app

React 18 + Vite + Tailwind. It talks to the API in [`../Backend`](../Backend) (the Vite dev server proxies `/api`, `/ws` and `/pay` to port 3000). Setup and a demo walkthrough are in [`../Backend/docs/DEMO.md`](../Backend/docs/DEMO.md).

```bash
npm install
npm run dev      # http://localhost:5173
npm run lint
npm run build
```

## Folder structure

```
src/
├── main.jsx  App.jsx  index.css      entry point, routes, Tailwind styles
├── pages/                            one folder per screen that has parts of its own
│   ├── Welcome  AuthCallback  Track  History  Receipt  SavedPlaces
│   ├── rider/       RiderHome + RideStatus, OtpCard, FareBreakdown
│   ├── driver/      DriverHome + useDemoCar (the self-driving demo car used without GPS)
│   └── onboarding/  Onboarding + ProfileStep, VerifyStep, DriverStep, PendingStep, Steps
├── components/
│   ├── layout/      TopBar, Menu
│   ├── ride/        RideProgress, Chat, RateRide, CancelDialog, SosDialog
│   ├── map/         MapView (Ola Maps with an OpenStreetMap fallback), PlaceSearch
│   └── common/      Avatar, Stars, RatingText, ErrorText
├── api/             client.js (fetch wrapper), auth.js (OAuth sign-in and tokens)
├── context/         session.jsx (who is signed in)
├── hooks/           useLiveUpdates (WebSocket refresh), useInterval
└── utils/           format.js (rupees, dates, names, map defaults)
```

Rule of thumb: a component used by one screen sits next to that screen; a component used by several goes in `components/`.
