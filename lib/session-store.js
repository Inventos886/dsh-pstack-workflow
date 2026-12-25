// 会话级 Poteto 状态（sidecar 域 pstack_workflow 的 sessions 表）：记录解析与存储读写。
// 只用 node: 内置模块与相对导入；读取同步、写入异步。

import { PLAYBOOKS } from './playbooks.js';

export const SESSION_DOMAIN_NAME = 'pstack_workflow';
export const SESSION_DOMAIN_VERSION = 1;
export const SESSION_TABLE = 'sessions';

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 严格校验会话记录并返回不含多余字段的新对象。 */
export function parseSessionRecord(value) {
  if (!isPlainObject(value)) throw new TypeError('会话记录必须是 JSON 对象');
  for (const key of ['workflowEnabled', 'skillLoaded', 'playbook']) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) throw new TypeError(`会话记录缺少字段：${key}`);
  }
  if (typeof value.workflowEnabled !== 'boolean') throw new TypeError('会话记录字段 workflowEnabled 必须是布尔值');
  if (typeof value.skillLoaded !== 'boolean') throw new TypeError('会话记录字段 skillLoaded 必须是布尔值');
  const { playbook } = value;
  if (playbook !== null && (typeof playbook !== 'string' || !PLAYBOOKS.includes(playbook))) {
    throw new TypeError(`会话记录字段 playbook 必须是 null 或合法 playbook 名称：${String(playbook)}`);
  }
  return { workflowEnabled: value.workflowEnabled, skillLoaded: value.skillLoaded, playbook };
}

/** DSH storageDomain 域声明：per-record 布局，唯一表 sessions。 */
export const sessionDomainSpec = {
  name: SESSION_DOMAIN_NAME,
  version: SESSION_DOMAIN_VERSION,
  layout: 'per-record',
  tables: {
    [SESSION_TABLE]: {
      valueSchema: { parse: parseSessionRecord },
    },
  },
};

/** 打开会话 sidecar 域，返回同步 get、异步 put 与 close。 */
export async function openSessionStore(storageDomain) {
  const domain = await storageDomain.open(sessionDomainSpec);
  const table = domain.table(SESSION_TABLE);
  return {
    get(sessionId) {
      return table.get(sessionId);
    },
    async put(sessionId, record) {
      const parsed = parseSessionRecord(record);
      await table.put(sessionId, parsed);
    },
    close() {
      return domain.close();
    },
  };
}
