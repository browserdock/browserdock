# Self-hosted browserdock: the server and Chromium in one container.
#   docker build -t browserdock .
#   docker run -p 9700:9700 -v browserdock-data:/data browserdock
# The first start prints an admin token (or set BROWSERDOCK_ADMIN_TOKEN).
# Open http://<host>:9700 and sign in with it.
FROM mcr.microsoft.com/playwright:v1.65.2-noble

RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY dist ./dist
COPY examples ./examples

ENV BROWSERDOCK_HOME=/data \
    NODE_ENV=production
RUN mkdir -p /data && chown -R pwuser:pwuser /data
USER pwuser
VOLUME /data
EXPOSE 9700
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD node -e "fetch('http://127.0.0.1:9700/api/health').then(r=>process.exit(r.status<500?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/cli.js", "serve", "--remote", "--port", "9700"]
