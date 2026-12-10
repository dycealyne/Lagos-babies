# Lagos Babies

A Lagos Life (Vatar) community web app for players to create profiles, collect rewards, connect in live chat, explore the player directory and leaderboard, and celebrate the community founders.

## Features
- Email-link sign-in and persistent player sessions
- First-time player profile onboarding (username, gender, location, optional avatar)
- 100 welcome points for new players
- Daily 10-point reward with one-claim-per-day protection
- Player directory and points leaderboard
- Live community lobby chat
- Medal progression and profile rings
- Settings, profile editing, and sign-out
- Appreciation page for SHALOM (Vatar / Lagos Life) and Suzzie (Lagos Babies Group)
- Responsive layouts and animated visual styling

## Stack
- React 19 + TypeScript
- Vite
- Tailwind CSS
- AppDeploy client and backend SDK

## Development
The source is configured for the AppDeploy runtime. The `@appdeploy/client` and `@appdeploy/sdk` packages are provided by that platform's build/runtime environment.

```bash
npm install
npm run dev
```

## Deployment
Live app: https://lagos-babies-axe6gr.v2.appdeploy.ai/

Backend routes and persistence use the AppDeploy SDK. Configure the AppDeploy environment and authentication provider before deploying outside the original AppDeploy project.
