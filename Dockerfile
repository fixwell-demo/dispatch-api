# Every dependency, to compile with. Only `dist` leaves this stage.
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

# The production dependencies, in layers that both images share and that change
# only with the lockfile.
FROM node:22-alpine AS deps
ENV NODE_ENV=production SCARF_ANALYTICS=false
WORKDIR /app
COPY package.json package-lock.json ./
# Optional and peer packages are left out too: they would pull the Prisma CLI
# and its dependency tree in as optional peers of @prisma/client.
RUN npm ci --omit=dev --omit=optional --omit=peer && npm cache clean --force

# Tool image: what migrating and seeding need, without root. Compose runs it.
FROM deps AS tools
ENV CHECKPOINT_DISABLE=1
# Adds the Prisma CLI, at the lockfile's version, on top of the layer above
# (`npm ci` would install everything again).
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY prisma.config.ts ./
COPY prisma ./prisma
COPY --from=build /app/dist ./dist
USER node

# Last, so that a plain `docker build` makes the API image.
FROM deps AS runtime
COPY --from=build /app/dist ./dist
# The demo page, served as it is.
COPY public ./public
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]
