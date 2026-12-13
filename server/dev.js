// Development entry: pin the API to 8787, which the Vite proxy expects. Tools that start the
// website export PORT for it, and the API must not pick that up. `npm start` uses index.js,
// which honours PORT like any host (Render, Railway, ...) expects.
process.env.API_PORT ??= '8787'
await import('./index.js')
