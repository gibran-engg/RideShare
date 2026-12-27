# RideShare as one container: the web app is built first, then served by the Node server together with
# the API (/api), the admin site (/admin) and, in demo mode, the test sign-in (/oauth).
#
#   docker build -t rideshare .
#   docker run -p 3000:3000 -e DEMO_MODE=true -e PUBLIC_URL=http://localhost:3000 \
#       -e SESSION_SECRET=change-me -e PAYMENT_WEBHOOK_SECRET=change-me rideshare

# ---- 1. Build the web app (Vite) ----
FROM node:24-slim AS web
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
# Optional: map tiles from Ola Maps (the app falls back to OpenStreetMap without it).
ARG VITE_OLA_MAPS_API_KEY=""
ENV VITE_OLA_MAPS_API_KEY=$VITE_OLA_MAPS_API_KEY
RUN npm run build

# ---- 2. The server (TypeScript that Node runs directly: no build step) ----
FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev
COPY backend/ ./
COPY --from=web /app/frontend/dist /app/frontend/dist
# Uploads (and, without DATABASE_URL, the local PGlite database) live in data/. Mount a volume here to keep them across restarts.
RUN mkdir -p data && chown -R node:node data
USER node
ENV PORT=3000
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/api/v1/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.ts"]
