# Frerobuddy

A simple English ⇄ French translator. The page is static; translations run through a
Cloudflare Worker that holds the Gemini API key, so no secret is ever exposed in the page.

- `index.html` — the translator page (published via GitHub Pages)
- `worker.js` — the Cloudflare Worker that proxies to Gemini (deploy separately in Cloudflare)

## How it works
Browser → GitHub Pages (this page) → Cloudflare Worker → Google Gemini
