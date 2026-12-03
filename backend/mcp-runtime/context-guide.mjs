import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import path from 'node:path';

const guide = 'docs/development-guide.html';
const index = 'services/README.md';
const projectRules = ['AGENTS.md', 'rules/README.md', 'FINAL_GOAL.md', 'TODO.md', 'AI_TASKS.md'];
const maxSourceBytes = 48 * 1024;
const maxExcerpt = 750;
const maxResults = 2;

// Aliases only route the request. The passages come from the current project docs.
const services = [
  ['frontend', ['前端', '页面布局', '界面布局', '组件', '按钮', '样式', '看板', '仪表板', '表单', 'frontend', 'layout', 'component', 'button', 'dashboard', 'css'], 'front/CONTRACT.md', ['front/App.tsx', 'front/features/']],
  ['chat-ui', ['聊天界面', '聊天框', '聊天面板', '对话框', '消息显示', '聊天输入', 'composer', 'chat panel', 'chat ui', 'chat sidebar'], 'front/CONTRACT.md', ['front/chat/']],
  ['agent-runtime', ['聊天', '对话流', '流式', '发消息', '停止生成', '切换ai', '切换模型', '换模型', 'switch engine', 'handoff', 'chat', 'streaming', 'sse', '/api/chat'], 'backend/agent-runtime/CONTRACT.md', ['backend/agent-runtime/server.mjs', 'contracts/runtime-api.md']],
  ['workspace', ['历史', '会话', '归档', '偏好', 'session history', 'conversation history', 'session does not exist', 'session', 'sessions', 'preferences', '/api/sessions'], 'backend/workspace/CONTRACT.md', ['backend/workspace/store.mjs']],
  ['app-builder', ['文件读写', '写文件', '执行命令', '页面截图', '回退文件', 'file write', 'command execution', 'snapshot', 'page_read', 'page_rollback'], 'backend/app-builder/CONTRACT.md', ['backend/app-builder/']],
  ['mcp-runtime', ['mcp工具', '技能', 'mcp', 'skills', 'tool schema', 'project_context'], 'backend/mcp-runtime/CONTRACT.md', ['backend/mcp-runtime/server.mjs', '.agents/skills/']],
  ['ai-config', ['配置ai', 'ai配置', 'ai设置', '登录', '账号', '凭据导入', 'api key', 'login', 'auth.json', 'ai settings', 'ai configuration', 'credentials'], 'kernel/services/ai-config/CONTRACT.md', ['kernel/services/ai-config/', 'kernel/ui/setup/']],
  ['engines', ['模型列表', '模型选择', '引擎适配', 'grok', 'opencode', 'claude', 'codex', 'provider adapter', 'model catalog'], 'kernel/engines/CONTRACT.md', ['kernel/engines/providers/']],
  ['external-mcp', ['外部mcp', '外部接入', 'external mcp', 'external ai'], 'kernel/services/mcp-access/CONTRACT.md', ['kernel/services/mcp-access/']],
  ['configuration', ['项目配置', '文件夹改名', '临时配置目录', '配置接管', 'project setup', 'rename project', 'configuration capsule'], 'kernel/configuration/CONTRACT.md', ['kernel/configuration/']],
  ['tooling', ['共用工具', '共享依赖', 'node版本', '工具缓存', 'shared tools', 'shared runtime', 'npm cache'], 'kernel/tooling/CONTRACT.md', ['kernel/tooling/']],
  ['runtime-manager', ['打不开', '启动失败', '关闭服务', '重启', '端口', '健康检查', '多开', 'restart', 'port', 'health check', 'startup', 'service status', 'eaddrinuse', 'port_occupied', 'service_not_ready', '本地服务连接失败'], 'kernel/services/runtime-manager/CONTRACT.md', ['kernel/services/runtime-manager/', 'config/runtime.json']],
  ['launcher', ['安装', '启动器', '打包', '编译app', 'dock', 'launcher', 'install', 'packaging'], 'kernel/launcher/CONTRACT.md', ['Saplingagent.sh', 'kernel/launcher/']],
  ['kernel', ['内核更新', '升级内核', '内核恢复', 'kernel update', 'kernel restore', 'manifest'], 'kernel/CONTRACT.md', ['kernel/manifest.json', 'kernel/manager.mjs']],
  ['business-service', ['业务接口', '新服务', '新增后端', '后台任务', '后台服务', '新功能', 'new service', 'background job', 'backend feature', 'backend service', '/health', 'services.json'], 'kernel/services/runtime-manager/CONTRACT.md', ['backend/', 'front/features/', 'config/services.json']],
].map(([service, aliases, source, entries]) => ({ service, aliases, source, entries }));

function normalized(text) {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

const wordCharacter = /^[a-z0-9_-]$/;
const hasHan = /\p{Script=Han}/u;
function mentions(text, phrase) {
  if (hasHan.test(phrase)) return text.replaceAll(' ', '').includes(phrase);
  let offset = text.indexOf(phrase);
  while (offset !== -1) {
    if (!wordCharacter.test(text[offset - 1] || '') && !wordCharacter.test(text[offset + phrase.length] || '')) return true;
    offset = text.indexOf(phrase, offset + 1);
  }
  return false;
}

async function publicPath(root, relative, type) {
  const file = path.join(root, relative);
  try {
    const info = await lstat(file);
    const expectedType = type === 'directory' ? info.isDirectory() : info.isFile() && info.nlink === 1;
    if (expectedType && await realpath(file) === file) return file;
  } catch {
    // Optional route files can be absent in customized templates.
  }
  return null;
}

async function excerpt(root, relative, terms, aliases) {
  const file = await publicPath(root, relative, 'file');
  if (!file) return null;
  let handle;
  try {
    handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1) return null;
    const buffer = Buffer.alloc(maxSourceBytes);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const bytes = buffer.subarray(0, bytesRead);
    if (!bytes.length || bytes.includes(0)) return null;
    const lines = bytes.toString('utf8').split(/\r?\n/);
    const findLine = words => lines.findIndex(line => line.length > 15 && words.some(word => mentions(normalized(line), word)));
    const directHit = findLine(terms);
    const hit = directHit < 0 ? findLine(aliases) : directHit;
    let start = hit < 0 ? 0 : Math.max(0, hit - 1);
    while (start < lines.length && !lines[start].trim()) start++;
    const content = Array.from(lines.slice(start, start + 8).join('\n').trimEnd()).slice(0, maxExcerpt).join('');
    return content ? { path: relative, startLine: start + 1, content } : null;
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

async function customRoutes(root, request) {
  // Probe names supplied in the request. Never enumerate or descend a source tree.
  const paths = [...request.matchAll(/(?:backend|front\/features)\/([\p{L}\p{N}][\p{L}\p{N}_-]{0,63})(?![\p{L}\p{N}_-])/gu)];
  const explicit = new Set(paths.map(match => match[0]));
  const words = request.match(/[\p{L}\p{N}][\p{L}\p{N}_-]{0,63}/gu) || [];
  const names = [...new Set([...paths.map(match => match[1]), ...words])].slice(0, 10);
  const routes = await Promise.all(names.flatMap(name => ['backend', 'front/features'].map(async prefix => {
    const directory = prefix + '/' + name;
    if (directory === 'backend/features' || services.some(service => service.source.startsWith(directory + '/'))) return null;
    if (!await publicPath(root, directory, 'directory')) return null;
    const docs = ['CONTRACT.md', 'SERVICE.md', 'README.md'].map(file => directory + '/' + file);
    const available = await Promise.all(docs.map(file => publicPath(root, file, 'file')));
    const source = docs[available.findIndex(Boolean)] || null;
    return { service: directory, entries: [directory + '/'], source, terms: [normalized(name)], score: explicit.has(directory) ? 100 : 35 };
  })));
  return routes.filter(Boolean);
}

export async function findProjectContext(root, request) {
  const projectRoot = await realpath(root);
  const topic = normalized(request);
  const matches = services.flatMap(service => {
    const entries = service.entries.map(entry => entry.replace(/\/$/, '').toLowerCase());
    const terms = [...service.aliases, service.service, ...entries].filter(term => mentions(topic, term));
    if (!terms.length) return [];
    const specificity = Math.max(...terms.map(term => [...term].length));
    const named = mentions(topic, service.service) || entries.some(entry => mentions(topic, entry));
    return [{ ...service, terms, score: (named ? 60 : 0) + specificity + Math.min(5, terms.length - 1) }];
  });
  matches.push(...await customRoutes(projectRoot, request));
  const byDocument = new Map();
  for (const match of matches.sort((a, b) => b.score - a.score)) {
    const key = match.source || match.service;
    const previous = byDocument.get(key);
    if (previous) {
      previous.entries = [...new Set([...previous.entries, ...match.entries])].slice(0, 4);
      previous.terms.push(...match.terms);
    } else if (byDocument.size < maxResults) {
      byDocument.set(key, match);
    }
  }
  const ranked = [...byDocument.values()];
  const files = await Promise.all(ranked.map(match => match.source ? excerpt(projectRoot, match.source, match.terms, match.aliases || []) : null));
  return {
    mode: 'focused',
    guide,
    rules: projectRules,
    matches: ranked.map((match, i) => ({
      service: match.service, entries: match.entries, document: match.source,
      ...(files[i] ? {} : { excerptUnavailable: true }),
    })),
    excerpts: files.filter(Boolean),
    ...(!ranked.length ? { index, hint: 'Use a more specific task, service name, path or API route.' } : {}),
  };
}
