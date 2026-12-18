FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/vision/package.json packages/vision/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/

RUN npm ci --ignore-scripts

COPY packages/shared packages/shared
COPY apps/server apps/server

RUN npm rebuild argon2
RUN npm --workspace=@cubeduel/shared run build
RUN npm --workspace=@cubeduel/server run db:generate
RUN npm --workspace=@cubeduel/server run build

FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/package.json ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/shared/package.json ./packages/shared/package.json
COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/apps/server/package.json ./apps/server/package.json
COPY --from=builder /app/apps/server/prisma ./apps/server/prisma
COPY --from=builder /app/apps/server/dist ./apps/server/dist

EXPOSE 4000
CMD ["node", "apps/server/dist/index.js"]
