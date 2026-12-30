ARG BUN_VERSION=1.5-slim

FROM oven/bun:${BUN_VERSION} AS build
WORKDIR /app
COPY package.json bun.lock build.js ./
RUN bun install --frozen-lockfile
COPY src ./src
RUN bun run build

FROM gcr.io/distroless/cc-debian13:nonroot
WORKDIR /app
COPY --from=build --chown=nonroot:nonroot /app/dist/app ./app

ENV MQTT_HOST=mosquitto \
    MQTT_PORT=1883 \
    DEVICE_NO=VM-BJ-001,VM-BJ-002,VM-BJ-003 \
    REPORT_INTERVAL=10000 \
    MQTT_MAX_RECONNECTS=5 \
    NODE_ENV=production

CMD ["./app"]
