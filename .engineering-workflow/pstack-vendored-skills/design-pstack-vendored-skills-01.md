# 设计说明：随包纳入 Cursor Team Kit 技能（0.1.1）

## 数据与目录

- `upstream/cursor-team-kit/` 保存原始快照：`LICENSE`、`lock.json`、`skills/{deslop,control-ui,control-cli}/SKILL.md`，与 pstack 快照并列且保持原样。
- `lib/upstream.js` 新增 `PINNED_CURSOR_TEAM_KIT`，记录 source、commit、path 与 skills 列表；`generate-skills.mjs` 生成前校验 lock 与 pin 一致。
- `generate-skills.mjs` 将 3 个技能复制到 `dist/pstack/skills/<name>`，并复制 LICENSE 与 lock.json 到 `dist/pstack/cursor-team-kit/`；与 pstack 技能重名时报错。
- 不修改技能内容，不新增 override 文件（保持 `overrides/pstack/` 恰好 27 个），因为三个技能文本不含 Cursor 专属工具名。

## 检查与测试

- `check-skills.mjs`：期望计数 63（60 加 3），`OUT_OF_SCOPE_SKILLS` 只保留 `signal`；校验快照目录、锁定字段、dist 中 3 个技能、cursor-team-kit 的 LICENSE 与 lock、`poteto-help` 与 `dsh.md` 的随包说明；相对引用解析将 3 个技能纳入随包集合。
- `tests/static.test.js`：更新 `LEGACY_EXTRA_SKILLS`（移除 3 个技能），新增 pin 与 lock 测试，技能树测试断言 63 个并与上游快照逐字节一致。
- `check-manifest.mjs` 与 `package.json` 的 `files` 增加 `upstream/cursor-team-kit/lock.json`。

## 文档与适配

- `overrides/pstack/docs/harness/dsh.md`：说明 3 个技能随包及加载方式，新增“随包的 Cursor Team Kit 技能”小节。
- `overrides/pstack/skills/poteto-help/SKILL.md`：增加三行技能索引，改为随包说明。
- `overrides/pstack/skills/poteto-mode/SKILL.md`：触发条款改为随包技能。
- README 与 AGENTS 更新技能计数、0.1.1 版本、安装 URL 与署名；新增本任务文档。

## 发布步骤

1. 运行 `pnpm run ci`。
2. 用 `npm pack` 生成 `.tmp/pack/dsh-pstack-workflow-0.1.1.tgz`。
3. 提交 main（`ALLOW_MAIN_COMMIT=1`），打 annotated tag `v0.1.1` 并推送（`ALLOW_MAIN_PUSH=1`）。
4. 用 GitHub API 创建 Release 并上传 tarball 附件。
5. 执行 `npm publish`，核对 npm 版本、dist.shasum、Release 与远端引用。

## 风险与限制

- 发布是外部不可逆操作，仅按用户本轮明确授权执行；若 npm 需要 OTP 或 GitHub 凭据失效，停在已提交、已打包状态并报告。
- GitHub API 创建 Release 使用本机 `~/.config/gh/hosts.yml` 凭据；推送使用 SSH。
