# Build the existing backend and a frontend with BACKEND_ORIGIN set to
# http://127.0.0.1:8000 before building this temporary single-Pod image.
ARG BACKEND_IMAGE=wound-splat-backend:runpod-base
ARG FRONTEND_IMAGE=wound-splat-frontend:runpod-base
FROM ${FRONTEND_IMAGE} AS frontend
FROM ${BACKEND_IMAGE} AS backend

USER root
RUN apt-get update && apt-get install -y --no-install-recommends tini curl \
    && rm -rf /var/lib/apt/lists/*
COPY --from=frontend /usr/local/bin/node /usr/local/bin/node
COPY --from=frontend /app/ /app/frontend/
COPY deploy/docker/backend_start.py /app/backend_start.py
COPY deploy/docker/runpod_start.py /app/runpod_start.py

# Only empty directories from the image are replaced. All mutable app data and
# the separately supplied model live on the Pod's mounted /workspace volume.
RUN rmdir /app/gaussian-splatting/data /app/gaussian-splatting/output /app/tissue/checkpoints \
    && ln -s /workspace/woundsplat-test/scan-data /app/gaussian-splatting/data \
    && ln -s /workspace/woundsplat-test/scan-output /app/gaussian-splatting/output \
    && ln -s /workspace/woundsplat-test/models /app/tissue/checkpoints \
    && chown -R woundsplat:woundsplat /app/frontend/.next \
    && node -e "const m=require('/app/frontend/.next/routes-manifest.json'); if (!m.rewrites.afterFiles.some(r => r.source === '/api/:path*' && r.destination === 'http://127.0.0.1:8000/:path*')) throw new Error('Frontend must be built for the local Runpod backend');"

WORKDIR /app
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --retries=4 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:3000/api/health', timeout=3)" || exit 1
ENTRYPOINT ["/usr/bin/tini", "--", "python", "/app/runpod_start.py"]
