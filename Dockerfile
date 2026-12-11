FROM denoland/deno:bin-2.9.9 AS deno

FROM node:22-bookworm-slim

WORKDIR /app
COPY --from=deno /deno /usr/local/bin/deno
RUN apt-get update && apt-get install -y --no-install-recommends python3 ca-certificates \
  && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY src ./src
COPY public ./public
ENV NODE_ENV=production HOST=0.0.0.0 DATA_DIR=/app/data MIN_FREE_DISK_MB=100 DENO_NO_UPDATE_CHECK=1 DENO_NO_PROMPT=1
RUN mkdir -p /app/data
EXPOSE 3000
CMD ["npm", "start"]
