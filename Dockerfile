FROM node:22-alpine AS build
# No install analytics from dependencies (@scarf/scarf).
ENV SCARF_ANALYTICS=false
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY nest-cli.json prisma.config.ts tsconfig.json tsconfig.build.json ./
COPY prisma ./prisma
COPY src ./src
RUN npm run build

# Tool image: the build stage (Prisma CLI, migrations and dist) without root.
# Compose uses it to migrate and seed.
FROM build AS tools
ENV NODE_ENV=production CHECKPOINT_DISABLE=1
USER node

FROM node:22-alpine
ENV NODE_ENV=production SCARF_ANALYTICS=false
WORKDIR /app
COPY package.json package-lock.json ./
# Optional and peer packages are left out too: they would pull the Prisma CLI
# and its dependency tree in as optional peers of @prisma/client.
RUN npm ci --omit=dev --omit=optional --omit=peer && npm cache clean --force
COPY --from=build /app/dist ./dist
# The demo page, served as it is.
COPY public ./public
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
