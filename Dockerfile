# Build stage
FROM node:20-alpine AS builder

# Install build dependencies for native compilation (sqlite3)
RUN apk add --no-cache python3 make g++

WORKDIR /app

COPY package*.json ./
RUN npm ci

# Production stage
FROM node:20-alpine

WORKDIR /app

# Copy dependencies and source files
COPY --from=builder /app/node_modules ./node_modules
COPY package*.json ./
COPY server.js ./
COPY logo.png ./
COPY public/ ./public/

# Create a directory for the persistent SQLite database
RUN mkdir -p /app/data && chown -R node:node /app/data

USER node

EXPOSE 3000

ENV PORT=3000
ENV NODE_ENV=production

CMD ["node", "server.js"]
