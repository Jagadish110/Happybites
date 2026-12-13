// Vercel runs the Express API as one serverless function; vercel.json sends every /api/* request here.
import { createApp } from '../server/app.js'

export default createApp()
