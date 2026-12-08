# syntax=docker/dockerfile:1.29.0

FROM node:26.14.0-alpine AS deps
WORKDIR /app

COPY package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci

FROM node:26.14.0-alpine AS build
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules

COPY . .

RUN npm run build
RUN npm prune --omit=dev

FROM node:26.14.0-alpine AS runtime
WORKDIR /app

RUN apk add --no-cache ffmpeg

ENV NODE_ENV=production

COPY package*.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/public ./public

RUN mkdir -p /app/logs /app/public/icons /app/data/icons /app/data/ccg-media \
    && chown node:node /app/logs /app/data/icons /app/data/ccg-media

EXPOSE 3001
EXPOSE 3002

CMD ["npm", "start"]
