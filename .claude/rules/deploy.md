---
paths:
  - 'deploy/**'
  - 'apps/server/src/config/**'
---

# Deployment

- One image serves every role (`deploy/Dockerfile`, node:24-alpine, non-root). The role is chosen with `APP_ROLE=api|scheduler|worker|consumer|all`.
- Local stack: `docker compose -f deploy/docker-compose.yml up -d` starts Mongo 8 as a single-node replica set, which change streams require. Profiles `demo` and `app` add the echo mock target and the app. The profiles `postgres`, `localstack`, `kafka` and `nats` add the other backends. The `observability` profile adds `grafana/otel-lgtm` (collector, Tempo, Loki, Prometheus, Grafana on :3000); point the app at it with `OTEL_EXPORTER_OTLP_ENDPOINT=http://lgtm:4318`.
- The Helm chart is at `deploy/helm/cloud-trigger`, and supports split per-role Deployments (api, scheduler, worker, consumer) or a single one. `demo.*` adds throwaway Postgres, LocalStack and Kafka. Helm isn't installed locally; run it through `docker run --rm -v "$PWD:/apps" -w /apps alpine/helm:3.19.0 lint cloud-trigger`. Verify chart changes with `helm lint` plus `helm template`, in both modes.
- The image sets `SQLITE_PATH=/data/cloud-trigger.db` and declares `VOLUME /data`, owned by `node`. Don't set `DB_DRIVER` in the image: it would override the inference from `MONGO_URI`/`POSTGRES_URL`.
- Releases: release-please (`release-please-config.json`, `.release-please-manifest.json`) keeps a release PR open from conventional commits (as a GitHub App, `RELEASE_APP_CLIENT_ID`/`RELEASE_APP_PRIVATE_KEY`, so CI runs on that PR; `GITHUB_TOKEN` PRs trigger no workflows) and also bumps `appVersion` in `Chart.yaml` (yaml updater). Merging it runs `.github/workflows/release.yml`, which builds each arch on a native runner, pushes by digest, merges the manifest list in `ghcr.io/dragonxsx/cloud-trigger` and cosign-signs the digest. `sigstore/cosign-installer` publishes no floating major tag (`@v4` does not resolve), so pin it to a full version. The `image` job in `ci.yml` stays build-only and boots the image on SQLite until `/health/ready` answers (`/health/live` also answers in the no-database setup fallback). `values.yaml` `image.tag` is empty so the chart follows `appVersion`. `CHANGELOG.md` and `.release-please-manifest.json` are written by release-please and excluded from oxfmt (`.oxfmtrc.json`); don't hand-format them.
