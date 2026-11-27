# syntax=docker/dockerfile:1
FROM node:20-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production

# Installed first and separately so Docker only re-runs npm ci when the
# lockfile actually changes, not on every code edit.
#
# The trailing require() check is load-bearing, not decoration: npm has a
# known bug ("Exit handler never called!") where `npm ci` can exit 0 after
# actually failing partway through, leaving node_modules incomplete — Docker
# then happily builds and ships a broken image. Caught this directly while
# testing this exact Dockerfile. Forcing a real require() of the app's
# native/heaviest dependencies turns that silent corruption into a loud,
# immediate build failure instead of a 500 error after deploy.
COPY package.json package-lock.json ./
# A retry keyed on npm's own exit code isn't enough: this exact bug makes npm
# report success (exit 0) while node_modules is actually incomplete, so only
# the real require() check below can tell a bad install from a good one.
RUN for i in 1 2 3; do \
      rm -rf node_modules; \
      npm ci --omit=dev || true; \
      node -e "require('express'); require('bcrypt'); require('openai')" && exit 0; \
      echo "dependency install attempt $i did not verify, retrying..."; \
    done; \
    echo "dependency install failed verification 3 times" >&2; exit 1

COPY . .

EXPOSE 3000
CMD ["node", "--max-old-space-size=768", "server.js"]
