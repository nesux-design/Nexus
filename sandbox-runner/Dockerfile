FROM node:22-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    bash \
    build-essential \
    ca-certificates \
    curl \
    fd-find \
    ffmpeg \
    git \
    imagemagick \
    jq \
    python3 \
    python3-dev \
    python3-pip \
    python3-venv \
    ripgrep \
    sqlite3 \
    tree \
    unzip \
    wget \
    zip \
  && ln -sf /usr/bin/fdfind /usr/local/bin/fd \
  && rm -rf /var/lib/apt/lists/*

RUN npm install -g pnpm typescript tsx esbuild

RUN pip3 install --no-cache-dir --break-system-packages \
    numpy \
    pandas \
    scipy \
    matplotlib \
    seaborn \
    scikit-learn \
    sympy \
    pillow \
    opencv-python-headless \
    pypdf \
    python-docx \
    openpyxl \
    python-pptx \
    reportlab \
    beautifulsoup4 \
    lxml \
    requests \
    httpx \
    pytest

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
