FROM node:24-alpine

WORKDIR /app

# Copy package files for dependency installation
COPY package*.json ./

# Native dependencies may need compilation when no platform prebuild is available.
RUN apk add --no-cache --virtual .build-deps python3 make g++ \
    && npm ci --omit=dev \
    && apk del .build-deps

# Copy source files (tests excluded via .dockerignore)
COPY src/ ./src/
COPY scripts/ ./scripts/

# Set environment to production
ENV NODE_ENV=production

# Start the application
CMD ["npm", "start"]
