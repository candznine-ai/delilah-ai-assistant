# Production Dockerfile for Google Cloud Run / Render Free Tier / Railway
# Uses Node 22 Slim (includes built-in node:sqlite for delilah.db + full WebSocket support)
FROM node:22-slim

WORKDIR /app

# Install dependencies first (cached Docker layer)
COPY package*.json ./
RUN npm ci

# Copy application source
COPY . .

# Build Vite frontend + bundled Node server (dist/server.cjs)
RUN npm run build

ENV NODE_ENV=production
ENV PORT=8080

EXPOSE 8080

CMD ["npm", "start"]
