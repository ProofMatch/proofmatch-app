FROM node:22-slim
ARG STELLAR_CLI=27.1.0
ARG STELLAR_SHA256=9915fe63753d7154c26bb9e6410cf1d1ff9727a9b378e663c2790ab7a266af94
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl libdbus-1-3 libudev1 \
 && curl -fsSL -o /tmp/st.tgz https://github.com/stellar/stellar-cli/releases/download/v${STELLAR_CLI}/stellar-cli-${STELLAR_CLI}-x86_64-unknown-linux-gnu.tar.gz \
 && echo "${STELLAR_SHA256}  /tmp/st.tgz" | sha256sum -c - \
 && tar xzf /tmp/st.tgz -C /usr/local/bin stellar && rm /tmp/st.tgz \
 && apt-get purge -y curl && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY app ./app
COPY circuits ./circuits
COPY scripts/start.sh ./scripts/start.sh
RUN useradd -m pm && chown -R pm /app
USER pm
CMD ["./scripts/start.sh"]
