# 验收报告：随包纳入 Cursor Team Kit 技能（0.1.1）

日期：2026-12-25

## 结论

通过。3 个 Cursor Team Kit 技能已随包，版本升至 0.1.1，GitHub 提交、tag、Release 与 npm 发布均已完成并验证。

## 交付内容

- `upstream/cursor-team-kit/`：3 个技能原始快照、LICENSE 与 lock.json，钉定 `cursor/plugins` 提交 `ca782ed8b3c2c521cead8e1720d55c3a5dbf2347`。
- `lib/upstream.js`、`scripts/generate-skills.mjs`、`scripts/check-skills.mjs`、`scripts/check-manifest.mjs`、`tests/static.test.js`、`package.json`。
- `overrides/pstack/docs/harness/dsh.md`、`overrides/pstack/skills/poteto-help/SKILL.md`、`overrides/pstack/skills/poteto-mode/SKILL.md`。
- `README.md`、`AGENTS.md` 与 `.engineering-workflow/pstack-vendored-skills/` 文档。
- `dist/pstack/skills/{deslop,control-ui,control-cli}/SKILL.md` 与 `dist/pstack/cursor-team-kit/{LICENSE,lock.json}`。

## 验收标准核对

1. `dist/pstack/skills` 含 63 个技能目录（60 个 pstack 原生 + 3 个 Cursor Team Kit）；3 个新技能与上游快照逐字节一致。证据：`check-skills: ok (63 skills = 60 pstack + 3 cursor-team-kit, ...)` 与静态测试通过。
2. `upstream/cursor-team-kit/lock.json` 与 `PINNED_CURSOR_TEAM_KIT` 一致，`dist/pstack/cursor-team-kit/` 含 LICENSE 与 lock.json。证据：静态测试与 `check-skills` 通过；cursor-team-kit LICENSE 含 MIT 与 Cursor 署名。
3. 适配覆盖层、README 与 AGENTS 改为随包说明，并与 63 个技能计数一致。证据：当前 diff 与 `check-skills` 断言。
4. `pnpm run ci` 通过：构建 63 个技能、类型检查、lint、清单检查、技能检查、148 项离线测试全部通过。
5. GitHub 与 npm：提交 `4130dd3c8d187af2a03b5b2bf7b9ad5fc236c47b` 已推送 `main`；annotated tag `v0.1.1` 已推送；GitHub Release `https://github.com/Inventos886/dsh-pstack-workflow/releases/tag/v0.1.1`（release id 497250812）含附件 `dsh-pstack-workflow-0.1.1.tgz`（519704 字节，SHA-256 `852cfeb86e2f8e4f9b214437b2ea1fed541f446c83d94b46890658347b78269b`，与本地 tarball 一致）。npm `dsh-pstack-workflow@0.1.1` 可查，`latest` 为 `0.1.1`，`dist.shasum` 为 `cd257e6a59e3885b2c0e3b3f9876c2af8c312e6d`，integrity 与本地 tarball 的 sha512 一致，发布文件 637 个。

## 未验证项与限制

- 未在真实 DSH Web 会话中加载 3 个新技能；验证范围为构建、清单、生成一致性、静态检查与离线测试。
- npm 发布通过网页 2FA 授权完成，注册表异步处理期间 PUT 返回 202；最终版本已上线并以 dist.shasum 与 integrity 校验。
- 本次从 tarball 发布，npm 元数据未记录 gitHead；以 tarball 校验值和提交/tag 对应关系核对发布内容。
