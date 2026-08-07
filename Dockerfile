# ─── Stage 1: Base ───────────────────────────────────────────────────────────
FROM node:18-alpine AS base

# Install OS-level dependencies needed by sharp (image processing)
RUN apk add --no-cache \
    libc6-compat \
    vips-dev \
    fftw-dev \
    gcc \
    g++ \
    make \
    python3

# ─── Stage 2: Dependencies ───────────────────────────────────────────────────
FROM base AS deps

WORKDIR /app

# Copy package files first (layer caching — only reinstalls if package.json changes)
COPY package*.json ./

# Install production dependencies only
RUN npm install --omit=dev

# ─── Stage 3: Production image ───────────────────────────────────────────────
FROM node:18-alpine AS runner

# Install runtime libs needed by sharp
RUN apk add --no-cache libc6-compat vips

WORKDIR /app

# Create a non-root user for security
RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 appuser

# Copy installed node_modules from deps stage
COPY --from=deps /app/node_modules ./node_modules

# Copy application source code
COPY . .

# Create uploads directory and set permissions
RUN mkdir -p public/uploads/product-images && \
    chown -R appuser:nodejs /app

# Switch to non-root user
USER appuser

# Expose app port
EXPOSE 3000

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
    CMD wget -qO- http://localhost:3000/ || exit 1

# Start the app
CMD ["node", "app.js"]
