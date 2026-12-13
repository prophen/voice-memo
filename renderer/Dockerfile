FROM node:24.14.0-bookworm-slim@sha256:d8e448a56fc63242f70026718378bd4b00f8c82e78d20eefb199224a4d8e33d8
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg=7:5.1.9-0+deb12u1 fonts-dejavu-core=2.37-6 \
    ca-certificates curl unzip libnss3 libatk-bridge2.0-0 libgbm1 libasound2 libxcomposite1 libxdamage1 libxrandr2 libxkbcommon0 libcups2 libpango-1.0-0 \
    && rm -rf /var/lib/apt/lists/*
ENV PRODUCER_HEADLESS_SHELL_PATH=/opt/chrome-headless-shell-linux64/chrome-headless-shell
RUN curl -fsSL --retry 3 https://storage.googleapis.com/chrome-for-testing-public/155.0.8059.39/linux64/chrome-headless-shell-linux64.zip -o /tmp/chrome.zip \
    && unzip -q /tmp/chrome.zip -d /opt && rm /tmp/chrome.zip && "$PRODUCER_HEADLESS_SHELL_PATH" --version
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit && npm cache clean --force
COPY server.mjs size.mjs audio.mjs fixture.mjs normalize.mjs template.mjs caption-style.mjs ./
USER node
EXPOSE 8080
CMD ["node","server.mjs"]
