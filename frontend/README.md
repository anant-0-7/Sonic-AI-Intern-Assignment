# Frontend

React, TypeScript, Vite, React Router and TanStack Query. The app uses Tailwind CSS, Radix UI primitives, Lucide icons and locally bundled fonts. All data and actions use the Express API described in the [project README](../README.md). Mail, database and model credentials stay in the backend.

Run `npm run demo` here after installing both applications. It starts a temporary database, preview-only backend and the frontend at http://127.0.0.1:5173. Use `npm run dev` to start only Vite with a separately running backend. The dev server proxies `/api` to port 4000. Set `API_PORT` in the terminal if the backend is on a different port. For a production deployment, serve `dist` with a fallback to `index.html` for UI routes and a same-origin reverse proxy for `/api`.

Use `npm run check` for formatting, type checking and the build. See the project README for browser testing. Tests use only fictional data.
