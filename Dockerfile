# Build stage
FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# Production stage
FROM node:22-alpine
WORKDIR /app
# bubblewrap + prlimit: only used with CODE_SANDBOX=local (the container must allow user namespaces).
RUN apk add --no-cache bubblewrap util-linux-misc
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/public ./public
# SQLite file location (DB_TYPE=sqlite); mount a volume here to keep data.
RUN mkdir -p /app/database /app/media && chown node:node /app/database /app/media
USER node
EXPOSE 3000
ENV NODE_ENV=production
# Migrations run on start (DB_MIGRATIONS_RUN=true by default).
CMD ["node", "dist/main.js"]
