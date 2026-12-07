# Ordinal: one Node process serves the web app, the API and live updates.
# Node 24 for the built-in SQLite module.

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/server ./server
COPY --from=build /app/src ./src
COPY --from=build /app/tsconfig.json ./
# The database lives on a mounted volume (see fly.toml).
ENV DB_PATH=/data/courtside.db
EXPOSE 8080
# Starts as root only to fix the volume's ownership, then runs as "node".
CMD ["sh", "server/start.sh"]
