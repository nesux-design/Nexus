FROM node:22-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    curl \
    ffmpeg \
    git \
    jq \
    python3 \
    python3-pip \
    python3-venv \
  && rm -rf /var/lib/apt/lists/*

RUN useradd -m -u 1001 runner && mkdir -p /data && chown runner:runner /data
WORKDIR /app
COPY server.mjs /app/server.mjs

USER runner
ENV NODE_ENV=production \
    PORT=8787 \
    HOST=0.0.0.0 \
    SANDBOX_DATA_DIR=/data

EXPOSE 8787
CMD ["node", "/app/server.mjs"]
