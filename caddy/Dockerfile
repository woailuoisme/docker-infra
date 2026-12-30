ARG CADDY_VERSION=2.11
ARG BUILDPLATFORM
ARG TARGETOS
ARG TARGETARCH

FROM --platform=$BUILDPLATFORM caddy:${CADDY_VERSION}-builder-alpine AS builder
ARG TARGETOS
ARG TARGETARCH

ENV CGO_ENABLED=0
ENV GOOS=${TARGETOS}
ENV GOARCH=${TARGETARCH}
ENV GOPROXY=https://goproxy.cn,https://proxy.golang.org,direct

# crowdsec v1.8.1 引入 jsonschema v0.7.7 与 coraza v3.8 不兼容，固定回 v0.4.6
RUN xcaddy build \
    --output /usr/bin/caddy \
    --replace github.com/kaptinlin/jsonschema=github.com/kaptinlin/jsonschema@v0.4.6 \
    --with github.com/caddyserver/transform-encoder \
    --with github.com/mholt/caddy-l4@v0.1.3 \
    --with github.com/caddy-dns/cloudflare@v0.2.4 \
    --with github.com/caddy-dns/alidns@v1.0.29 \
    --with github.com/caddy-dns/tencentcloud@v0.4.3 \
    --with github.com/caddyserver/replace-response \
    --with github.com/mholt/caddy-ratelimit@v0.1.0 \
    --with github.com/sagikazarmark/caddy-fs-s3@v0.12.0 \
    --with github.com/corazawaf/coraza-caddy/v2@v2.7.1 \
    --with github.com/hslatman/caddy-crowdsec-bouncer/http@v0.15.2 \
    --with github.com/hslatman/caddy-crowdsec-bouncer/layer4@v0.15.2 \
    --with github.com/sablierapp/sablier-caddy-plugin@v1.0.2 \
    --with github.com/darkweak/souin/plugins/caddy@v1.7.10 \
    --with github.com/darkweak/storages/badger/caddy@v0.0.23 \
    --with github.com/darkweak/storages/otter/caddy@v0.0.23 \
    --with github.com/darkweak/storages/redis/caddy@v0.0.23

FROM caddy:${CADDY_VERSION}-alpine
LABEL maintainer="seaside <531773730@qq.com>"

ENV TZ=Asia/Shanghai

RUN apk add --no-cache nss-tools tzdata curl && \
    ln -snf /usr/share/zoneinfo/${TZ} /etc/localtime && \
    echo "${TZ}" > /etc/timezone

COPY --from=builder /usr/bin/caddy /usr/bin/caddy
