FROM node:22-bookworm-slim

WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./

# Next.js resolves rewrites at build time.
ARG BACKEND_ORIGIN=http://backend:8000
ENV BACKEND_ORIGIN=${BACKEND_ORIGIN} NEXT_TELEMETRY_DISABLED=1
RUN npm run build && chown -R node:node /app/.next

USER node
EXPOSE 3000
CMD ["npm", "run", "start", "--", "-H", "0.0.0.0"]
