# 需求规格：随包纳入 pstack 引用的 Cursor Team Kit 技能

## 目标

pstack 上游的 `poteto-mode` 与 `poteto-help` 引用了 `deslop`、`control-ui`、`control-cli`，当前包未随包，导致这些流程无法加载对应技能。本任务把这三个技能纳入 `dsh-pstack-workflow`，并完成 0.1.1 发布。

## 范围

- 纳入 `deslop`、`control-ui`、`control-cli` 三个技能，来源为 `cursor/plugins` 的 `cursor-team-kit` 提交 `ca782ed8b3c2c521cead8e1720d55c3a5dbf2347`。
- 更新生成、检查、测试、DSH 覆盖层与项目文档。
- 版本从 0.1.0 升至 0.1.1，提交 GitHub、创建 Release 并发布 npm。
- 不引入 cursor-team-kit 的其他技能，不改动 pstack 上游快照与运行时逻辑。

## 验收标准

1. `dist/pstack/skills` 含 63 个技能目录，即 60 个 pstack 原生技能加 3 个 cursor-team-kit 技能；三个新技能与上游快照逐字节一致。
2. `upstream/cursor-team-kit/lock.json` 与 `lib/upstream.js` 的钉定一致，`dist/pstack/cursor-team-kit/` 含 LICENSE 与 lock.json。
3. 适配覆盖层、README 与 AGENTS 不再声称这三个技能未随包，并与 63 个技能的计数一致。
4. `pnpm run ci` 全部通过。
5. GitHub 存在 v0.1.1 tag 与 Release（附件 `dsh-pstack-workflow-0.1.1.tgz`）；npm 上 `dsh-pstack-workflow@0.1.1` 可查、`latest` 指向 0.1.1，且 dist.shasum 与发布 tarball 一致。
