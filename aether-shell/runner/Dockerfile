FROM debian:bookworm-slim

ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update && apt-get install -y --no-install-recommends \
    bash ca-certificates coreutils curl git python3 python3-pip nodejs npm \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 --shell /bin/bash sandbox

USER 10001:10001
WORKDIR /workspace
ENV HOME=/home/sandbox
CMD ["bash"]
