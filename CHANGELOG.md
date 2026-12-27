# Changelog

## [0.1.1](https://github.com/dragonxsx/cloud-trigger/compare/v0.1.0...v0.1.1) (2026-12-27)


### Bug Fixes

* **ci:** pin cosign-installer to an existing tag ([#9](https://github.com/dragonxsx/cloud-trigger/issues/9)) ([fcb96fe](https://github.com/dragonxsx/cloud-trigger/commit/fcb96fee103b1a971f57e278823c2dcf0b62a466))

## 0.1.0 (2026-12-27)


### Features

* **api:** sort the jobs list on the server ([a25070f](https://github.com/dragonxsx/cloud-trigger/commit/a25070faeea79a91dc32eac2302696d021b22394))
* **auth:** in-app setup wizard, users and api keys replace env auth ([d2eacf0](https://github.com/dragonxsx/cloud-trigger/commit/d2eacf016d5cab825435976951b379401596aab5))
* connections - extract a job's inline config onto a new connection ([f2172f5](https://github.com/dragonxsx/cloud-trigger/commit/f2172f54d223e276027304045bbe14523e363f45))
* connections - import endpoints from OpenAPI documents ([a9b573c](https://github.com/dragonxsx/cloud-trigger/commit/a9b573cba5cf6a24f3b3d6b8aceb1811016fe650))
* connections - let event-source triggers run over connections ([3005d98](https://github.com/dragonxsx/cloud-trigger/commit/3005d98dc8a5d73c1613e4ccfe2931bb958110f3))
* connections - let notifiers send over saved connections ([1329666](https://github.com/dragonxsx/cloud-trigger/commit/13296667d0007ff9b4949768dec7986f59e694df))
* connections - saved connections with named endpoints for job targets ([f86c0b3](https://github.com/dragonxsx/cloud-trigger/commit/f86c0b369bc344605b4ebc9b135689da2c5c4c8e))
* environments - per-environment connection overlays ([3953682](https://github.com/dragonxsx/cloud-trigger/commit/39536828701aff9ed1b062933540f695956b1d39))
* notifications, sla, groups, chaining, backfill, feeds, oidc ([521723e](https://github.com/dragonxsx/cloud-trigger/commit/521723ef508fb640fc56d519b8e2f8a9a22e9a9e))
* providers, event triggers, workflows, Postgres/SQLite, MCP, OTel ([60e4060](https://github.com/dragonxsx/cloud-trigger/commit/60e4060dd5e60d598adb121e29be4fc28802a89c))
* secrets - encrypt provider secrets and the session secret at rest ([6d110d1](https://github.com/dragonxsx/cloud-trigger/commit/6d110d1f92decaa0e4ad2a1ec366bd1143af7c9b))
* **server:** move telemetry to the OpenTelemetry Node SDK ([#1](https://github.com/dragonxsx/cloud-trigger/issues/1)) ([fda84f1](https://github.com/dragonxsx/cloud-trigger/commit/fda84f195d65d3e36e4344a2ebbc797c911a2471))
* web - redesign the console around an app shell and live updates ([769b99d](https://github.com/dragonxsx/cloud-trigger/commit/769b99dd8c9f0a9dcdc48914c401ce35e9a5654b))
* **web:** canvas-first workflow editor ([#5](https://github.com/dragonxsx/cloud-trigger/issues/5)) ([24623a5](https://github.com/dragonxsx/cloud-trigger/commit/24623a5cbe5401fdbc7bf69fb363d4d0c0f0b095))
* **web:** lay out workflow graphs with dagre and route edges around nodes ([127117e](https://github.com/dragonxsx/cloud-trigger/commit/127117eccaf26cf61dfe42a0e803734ee4778d90))


### Bug Fixes

* **core:** no truncated flag on empty bodies ([ab948ff](https://github.com/dragonxsx/cloud-trigger/commit/ab948ff5a765677d794e33d8d1c1db0d1b4ecde2))
* engine - flag runs that breach their SLA and finish between checks ([f0ab2e2](https://github.com/dragonxsx/cloud-trigger/commit/f0ab2e26a4756d3b91e2a3eb49394e33a9318832))
* **engine:** durable workflow schedules, repair paging and run retention ([#3](https://github.com/dragonxsx/cloud-trigger/issues/3)) ([ebb23aa](https://github.com/dragonxsx/cloud-trigger/commit/ebb23aa2ea00913806f6422b444895bbc97a3522))
* **server:** redact webhook tokens and skip backfills in start lag ([#2](https://github.com/dragonxsx/cloud-trigger/issues/2)) ([e8c7b9e](https://github.com/dragonxsx/cloud-trigger/commit/e8c7b9ee0087e65c1830af6a0e5f2a73711fd0e8))
* web - follow the system color scheme until the user picks a theme ([b3fc16e](https://github.com/dragonxsx/cloud-trigger/commit/b3fc16e6ae9886ee94f63e49d9e931f991a1acac))
* **web:** colour run charts with the status badge palette ([bfd293d](https://github.com/dragonxsx/cloud-trigger/commit/bfd293d87e50f03beb9f723e6c36a447577350d0))
* **web:** readable after_job trigger label ([ce2d7bf](https://github.com/dragonxsx/cloud-trigger/commit/ce2d7bf7dffb914d85f8dd291f5858f5a7aca45b))
