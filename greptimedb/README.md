# GreptimeDB (统一可观测性与时序数据库)

基于开源分布式时序数据库 [GreptimeDB](https://github.com/GreptimeTeam/greptimedb)（`greptime/greptimedb:v1.3.1`）Standalone 单机模式，提供 **Metrics + Logs + Traces 三位一体**的统一存储、计算与多协议查询能力。

---

## 🌟 核心特性与适用场景

- **三信号一体化 (Unified Observability)**：在同一引擎内统一存储与关联查询指标（Metrics）、日志（Logs）和链路追踪（Traces）。
- **原生 OpenTelemetry (OTLP)**：通过统一入口 `/v1/otlp` 直接接收来自 `otel-collector`、Fluent Bit 或各语言 SDK 的 `traces` / `logs` / `metrics` 数据。
- **多协议写入与查询**：
  - **写入**：OTLP/HTTP、Prometheus Remote Write、InfluxDB Line Protocol（`/v1/influxdb/write`）、gRPC SDK、MySQL / PostgreSQL 协议。
  - **查询**：标准 SQL（HTTP `/v1/sql`、MySQL 协议、PostgreSQL 协议）与 PromQL，支持日志 Pipeline 解析与全文检索。
- **内置 Web Dashboard**：`4000` 端口自带 `/dashboard` 控制台，可直接执行 SQL / PromQL 查询与表结构浏览。

---

## 🏗️ 端口与持久化规范

### 1. 服务端口

| 协议 / 用途 | 容器端口 | 宿主机映射 | 说明 |
| :--- | :--- | :--- | :--- |
| **HTTP API & Dashboard** | `4000` | `4000:4000` | OTLP/HTTP、SQL API（`/v1/sql`）、健康检查（`/health`）、Web UI（`/dashboard`） |
| **gRPC** | `4001` | `4001:4001` | 原生 gRPC 高性能写入与查询协议 |
| **MySQL 协议** | `4002` | `4002:4002` | MySQL 客户端 / BI / 应用直连协议 |
| **PostgreSQL 协议** | `4003` | `4003:4003` | PostgreSQL 客户端 / Grafana / 应用直连协议 |

### 2. 持久化与网络

| 宿主机路径 | 容器内挂载路径 | 说明 |
| :--- | :--- | :--- |
| `${DATA_PATH}greptimedb` | `/greptimedb_data` | 数据文件与元数据持久化目录（对应 `--data-home=/greptimedb_data`） |

- **所属网络**：`backend`（同网络内容器通过 `greptimedb:4000` ~ `4003` 访问）。

---

## 🚀 快速启动

### 方式一：独立按需启动（不改根编排）

在仓库根目录执行：

```bash
docker compose -f docker-compose.yml -f greptimedb/docker-compose.yml up -d greptimedb
```

### 方式二：纳入根编排统一管理

在根目录 [docker-compose.yml](../docker-compose.yml) 的 `include:` 中添加：

```yaml
  - greptimedb/docker-compose.yml
```

然后启动并查看状态：

```bash
docker compose up -d greptimedb
docker compose ps greptimedb
```

### 健康检查与控制台

```bash
# 健康检查（返回 200 OK 且内容为 {}）
curl -sf http://127.0.0.1:4000/health
```

- **Web Dashboard**：浏览器打开 `http://127.0.0.1:4000/dashboard`

---

## 🔌 常用接入示例

### 1. 对接 OTel Collector（Logs + Metrics + Traces 一体化）

在 [otel-collector/config.yml](../otel-collector/config.yml) 中配置 `otlp_http` Exporter 指向 GreptimeDB：

```yaml
exporters:
  otlp_http/greptime_traces:
    endpoint: "http://greptimedb:4000/v1/otlp"
    headers:
      x-greptime-pipeline-name: "greptime_trace_v1"
    tls:
      insecure: true

  otlp_http/greptime_logs:
    endpoint: "http://greptimedb:4000/v1/otlp"
    tls:
      insecure: true

  otlp_http/greptime_metrics:
    endpoint: "http://greptimedb:4000/v1/otlp"
    tls:
      insecure: true
```

### 2. HTTP SQL 与 InfluxDB Line Protocol

```bash
# HTTP SQL 查询
curl -X POST http://127.0.0.1:4000/v1/sql \
  -H "Content-Type: application/x-www-form-urlencoded" \
  -d "sql=SHOW TABLES;"

# InfluxDB Line Protocol 写入（默认写入 public 库，可通过 db 参数指定）
curl -X POST "http://127.0.0.1:4000/v1/influxdb/write?db=public" \
  -d "cpu_usage,host=node01 value=0.65"
```

### 3. MySQL / PostgreSQL 协议直连

```bash
# PostgreSQL 客户端
psql -h 127.0.0.1 -p 4003 -d public

# MySQL 客户端
mysql -h 127.0.0.1 -P 4002 -D public
```

---

## 🔒 生产鉴权加固（可选）

当前 [docker-compose.yml](./docker-compose.yml) 未启用账号密码鉴权，仅建议在内网 `backend` 调试使用。如需开启认证，可在 `command` 中追加 `--user-provider`（推荐挂载凭据文件）：

```yaml
    command:
      - standalone
      - start
      - --http-addr=0.0.0.0:4000
      - --grpc-bind-addr=0.0.0.0:4001
      - --mysql-addr=0.0.0.0:4002
      - --postgres-addr=0.0.0.0:4003
      - --data-home=/greptimedb_data
      - --user-provider=static_user_provider:file:/etc/greptimedb/users.conf
```
