# mappainter-api for Cloud Run: the API (dist/main.js) and its migration command (dist/migrate.js).
# Build the bundle first, then the image, both in server/:
#
#   npm ci && npm run build && docker build -t mappainter-api .
#
# The private packages are already inside dist/, so this build needs no registry token.
FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY dist ./dist
RUN test -f dist/main.js && test -f dist/migrate.js && test -f dist/drizzle/meta/_journal.json
USER 1000:1000
EXPOSE 8080
CMD ["node", "dist/main.js"]
