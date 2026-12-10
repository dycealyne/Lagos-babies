# Lagos Babies

A Lagos Life (Vatar) community frontend for player profiles, rewards, the player directory, leaderboard, community chat and founder appreciation.

## Deploy to Vercel

1. Import this GitHub repository: https://github.com/dycealyne/Lagos-babies
2. Keep the Framework Preset as **Vite** (or let Vercel detect it).
3. Use **Node.js 22.x**.
4. Build command: `npm run build`
5. Output directory: `dist`
6. Install command: `npm install`
7. Deploy. No Vercel environment variables are required for the included browser demo.

The repository includes `vercel.json` and a Vercel-only adapter so the frontend does not try to import the private `@appdeploy/client` package during a Vercel build.

## Important: Vercel demo mode vs. the full community service

The Vercel deployment runs in **browser-local demo mode**. Demo sign-in, profiles, points and chat are stored in that browser's local storage. They do not sync across devices or between different players, and the demo is not a secure production authentication system.

The original live AppDeploy deployment continues to use the AppDeploy authentication, database, storage and realtime backend. To make the Vercel deployment a full multi-user production app, connect a real hosted authentication/database/realtime provider and replace the demo adapter with that provider's server-side API. Do not put service-role keys or database secrets in frontend environment variables.

## Development

Requirements: Node.js 22.12 or newer.

```bash
npm install
npm run dev
npm run build
npm run preview
```

## Project stack

- React 19 + TypeScript
- Vite 8
- Tailwind CSS
- Lucide icons

Live AppDeploy version: https://lagos-babies-axe6gr.v2.appdeploy.ai/
