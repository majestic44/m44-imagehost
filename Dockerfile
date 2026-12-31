FROM node:24-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY index.html vite.config.js ./
COPY public ./public
COPY src ./src
COPY scripts ./scripts
RUN npm run build && node scripts/prune-development.js

FROM node:24-alpine
ENV NODE_ENV=production IMAGEHOST_DATA_DIR=/data PORT=8080
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY server ./server
COPY src/branding/identity.js src/branding/pages.js ./src/branding/
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8080
CMD ["node", "server/index.js"]
