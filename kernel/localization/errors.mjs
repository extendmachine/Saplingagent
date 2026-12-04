// Stable codes remain technical identifiers. This catalog only explains failures.
export const errorMessages = {
  en: {
    credentialSource: ['The credential file could not be used.', 'Sign in with the official provider or choose the correct local JSON file.'],
    credentialSourceUnsupported: ['This application Agent cannot read a Codex file reference.', 'Use project sign-in or update the application Agent to use an official file.'],
    aiConfiguring: ['This project’s AI settings are open for changes.', 'Finish AI setup to resume chat. You can keep this page open.'],
    aiReload: ['The project’s AI process could not resume.', 'Keep your saved settings. Retry Finish in AI settings or check Project status and the local logs.'],
    aiReloadUnsupported: ['This running project cannot reload AI settings in place.', 'Stop this project from its launcher, then reopen AI settings.'],
    configurationModeInvalid: ['This configuration mode is not supported.', 'Close this page and reopen AI settings or full project setup from the current launcher.'],
    configurationClosing: ['AI setup is finishing.', 'Wait for this page to finish before opening it again.'],
    configurationRuntimeUnavailable: ['This running version cannot refresh its AI service independently.', 'Stop this project and reopen AI settings. Other projects can stay open.'],
    configurationRuntimeFailed: ['The project AI service did not confirm the change.', 'Check Project status, then try again from this page. Saved settings are retained.'],
    configurationRestart: ['AI settings were saved, but the project could not restart.', 'Open the existing app and check Project status and logs/project-launcher. Keep the saved settings; no rebuild or repeated credential import is needed.'],
    configurationMode: ['Another configuration mode is already active for this project.', 'Finish or close the existing configuration page, then reopen AI settings or full project setup from the launcher.'],
    aiOnly: ['This page changes AI settings only.', 'Use full project setup from the launcher to change the project name, folder, icon or app build. Your current project and saved AI settings are retained.'],
    unknown: ['The operation could not finish.', 'Try again. If it still fails, open Project status and check the project logs.'],
    network: ['The local service or AI provider could not be reached.', 'Check your connection and Project status. Start or restart the app if its services are unavailable, then retry.'],
    auth: ['The AI account could not be authenticated.', 'Open AI settings, sign in again or update this scheme’s credentials, then retry.'],
    quota: ['The AI provider refused the request because of an account or usage limit.', 'Check this provider’s account, quota and billing, or select another configured AI.'],
    busy: ['Another task is still using this project.', 'Wait for the current operation to finish, or stop the active conversation before trying again.'],
    changed: ['The project or conversation changed while this action was pending.', 'Refresh its status and try again. Your current draft has not been sent again.'],
    credentials: ['The selected credential file could not be imported.', 'Choose a complete supported JSON file, check its size and read permission, or use the official sign-in option.'],
    originChanged: ['The provider address has changed.', 'Enter the key for the new address, or select an endpoint without authentication.'],
    credentialExists: ['Credentials are already saved for this scheme.', 'Use the saved account, or explicitly select Replace existing credentials before importing again.'],
    missingAuth: ['No supported local login was found.', 'Use official sign-in, upload your own supported credential file, or configure an API scheme.'],
    grokAuth: ['A usable Grok Build account login is required.', 'Sign in to the official Grok Build CLI, then import ~/.grok/auth.json in AI settings. Select Replace existing credentials if one is already saved.'],
    grokExpired: ['The imported Grok access token has expired.', 'Sign in again in Grok Build, then select Replace existing credentials and import the renewed login in AI settings.'],
    grokCli: ['A compatible Grok Build CLI is unavailable.', 'Install or update the official Grok Build CLI, then reopen the project.'],
    grokApp: ['This application version does not support Grok Build account access.', 'Update the application code along with the kernel, then reopen AI settings.'],
    grokAgent: ['Grok Build could not complete the request.', 'Check the Grok account and network connection, then retry.'],
    grokStop: ['Grok Build has not confirmed that this conversation stopped.', 'Wait briefly and try Stop again. Check this project’s status if it remains active.'],
    input: ['Some settings are missing or invalid.', 'Check the highlighted fields, provider URL, model and credentials, then save again.'],
    setup: ['Project configuration has not finished yet.', 'Save the project and AI settings, complete Save & build app, and wait for restart before opening the app.'],
    frontendBuild: ['The project could not publish its frontend build.', 'Run npm run build in front/, check frontendDist and its index.html, then choose Restart app.'],
    dependency: ['A required local component could not start or be prepared.', 'Run Install / repair from Saplingagent.sh. Check your network and available disk space, then retry.'],
    permission: ['The operation was denied by the operating system or local access checks.', 'Open the app from its launcher and use its current local address. Check the project folder’s access permissions.'],
    conflict: ['The update overlaps with locally modified kernel files.', 'Review and merge the listed files before retrying. Keep your source backup; application files are preserved.'],
    kernel: ['This kernel package cannot be applied to the current installation.', 'Check the installed version and update source. Use an explicitly selected compatible backup if recovery is needed.'],
    session: ['This saved conversation is no longer available.', 'Keep your draft and select an existing conversation or start a new one. Nothing will be sent automatically.'],
    runtimeUnknown: ['The launcher could not verify the project runtime.', 'Wait briefly and retry. Check Project status and logs/project-launcher if the problem persists.'],
    stopped: ['The project has not confirmed that all its services stopped.', 'Wait briefly, then choose Stop app again. If it still fails, inspect logs/project-launcher and Project status.'],
    attachment: ['The file could not be attached.', 'Check its size and type, then select the file again. Wait for uploads to finish before sending.'],
    sessionTooLarge: ['The response exceeded conversation storage limits and was not saved.', 'Copy any unsaved output before leaving this page, then start a new conversation. Completed requests will not run again when retried.'],
    saveRejected: ['The response body could not be stored because its data was rejected.', 'Copy unsaved output before leaving this page and inspect local session data. The actual request result is retained when final-state saving succeeds.'],
    damagedSave: ['A pending save for this conversation is damaged.', 'Keep its files and check data/agent-runtime/pending-saves. Other conversations remain available.'],
    expiredReplay: ['This request is already in the conversation, but its retry record has expired.', 'Your saved messages are available. Send a new message to continue.'],
    stopUnconfirmed: ['This conversation has not confirmed stopping and may still be running.', 'Wait or choose Stop again. Other conversations remain available; this one stays reserved until its engine confirms completion.'],
    storage: ['The project could not save or read a local file.', 'Check available disk space and folder access. Keep this window open and retry saving before closing.']
  },
  zh: {
    credentialSource: ['无法读取此凭据文件。', '请在官方工具中重新登录，或选择正确的本机 JSON 文件。'],
    credentialSourceUnsupported: ['当前应用的 Agent 无法使用 Codex 凭据文件引用。', '请使用项目内登录，或更新应用 Agent 后引用官方文件。'],
    aiConfiguring: ['当前项目正在修改 AI 设置。', '在 AI 设置中点击完成后即可继续对话。可以保留当前页面。'],
    aiReload: ['当前项目的 AI 进程未能恢复。', '保留已保存的设置，在 AI 设置中重新点击完成，或查看项目状态和本地日志。'],
    aiReloadUnsupported: ['当前运行的项目无法单独重载 AI 设置。', '先从启动器停止本项目，再重新打开 AI 设置。'],
    configurationModeInvalid: ['不支持此配置模式。', '关闭此页面，并从当前启动器重新打开 AI 设置或完整项目配置。'],
    configurationClosing: ['AI 设置正在完成。', '等待当前页面完成后再重新打开配置。'],
    configurationRuntimeUnavailable: ['此运行版本无法单独刷新 AI 服务。', '请停止当前项目后重新打开 AI 设置。其他项目可继续运行。'],
    configurationRuntimeFailed: ['项目 AI 服务尚未确认变更。', '请检查“项目状态”，然后在当前页面重试。已保存的设置会保留。'],
    configurationRestart: ['AI 设置已保存，但项目未能重启。', '打开已有应用，检查“项目状态”和 logs/project-launcher。保留已保存的设置，无需重新构建或重复导入凭据。'],
    configurationMode: ['此项目已打开另一种配置模式。', '请先完成或关闭已有配置页面，再从启动器重新打开 AI 设置或完整项目配置。'],
    aiOnly: ['此页面仅用于修改 AI 设置。', '如需更改项目名称、文件夹、图标或构建应用，请从启动器进入完整项目配置。当前项目和已保存的 AI 设置会保留。'],
    unknown: ['操作未能完成。', '请重试；仍然失败时，打开“项目状态”并检查项目日志。'],
    network: ['无法连接本地服务或 AI 服务商。', '检查网络和“项目状态”；如果应用服务未运行，请启动或重启应用后重试。'],
    auth: ['AI 账号认证失败。', '打开 AI 设置，重新登录或更新当前方案的凭据，然后重试。'],
    quota: ['AI 服务商因账号或使用限额拒绝了请求。', '检查该服务商的账号、额度和账单，或选择另一个已配置的 AI。'],
    busy: ['其他任务仍在使用这个项目。', '请等待当前操作完成，或停止正在运行的对话后重试。'],
    changed: ['等待期间项目或对话已发生变化。', '刷新状态后重试。当前草稿不会被自动重新发送。'],
    credentials: ['无法导入所选凭据文件。', '请选择完整且受支持的 JSON 文件，检查大小和读取权限，或使用官方登录。'],
    originChanged: ['服务商地址已更换。', '请填写新地址的 API 密钥，或选择此接口无需密钥。'],
    credentialExists: ['当前方案已保存凭据。', '使用已保存账号；如需重新导入，请先明确勾选“替换已有凭据”。'],
    missingAuth: ['未找到受支持的本机登录。', '请使用官方登录、上传自己的受支持凭据文件，或配置 API 方案。'],
    grokAuth: ['需要有效的 Grok Build 账号登录。', '先在官方 Grok Build CLI 登录，再在 AI 设置中导入 ~/.grok/auth.json。已有凭据时请勾选“替换已有凭据”。'],
    grokExpired: ['导入的 Grok 访问令牌已过期。', '请重新登录 Grok Build，再到 AI 设置中勾选“替换已有凭据”并重新导入。'],
    grokCli: ['未找到兼容的 Grok Build CLI。', '请安装或更新官方 Grok Build CLI，然后重新打开项目。'],
    grokApp: ['当前应用版本不支持 Grok Build 账号接入。', '请同时更新应用代码和内核，再重新打开 AI 设置。'],
    grokAgent: ['Grok Build 未能完成请求。', '请检查 Grok 账号及网络连接，然后重试。'],
    grokStop: ['Grok Build 尚未确认此对话已停止。', '请稍候再点击“停止”。如果仍在执行，请检查本项目的状态。'],
    input: ['部分设置缺失或无效。', '检查提示的字段、服务商网址、模型及凭据，然后重新保存。'],
    setup: ['项目配置尚未完成。', '先保存项目和 AI 设置，再完成“保存并构建应用”；等待重启后打开应用。'],
    frontendBuild: ['项目未能生成可用的前端页面。', '请在 front/ 运行 npm run build，检查 frontendDist 及其中的 index.html，然后选择“重启应用”。'],
    dependency: ['所需的本地组件无法启动或准备失败。', '在 Saplingagent.sh 中运行“安装／修复”，检查网络和磁盘空间后重试。'],
    permission: ['操作被系统权限或本地访问检查拒绝。', '请从启动器打开应用并使用当前本机网址，同时检查项目文件夹的访问权限。'],
    conflict: ['此次更新与本地修改的内核文件冲突。', '先检查并合并列出的文件，再重试。保留源码备份；应用文件会保留。'],
    kernel: ['此内核包无法应用到当前安装。', '检查已安装版本和更新来源；需要恢复时，请明确选择兼容的备份。'],
    session: ['这个已保存的对话已不可用。', '保留草稿，选择已有对话或新建对话。系统不会自动发送内容。'],
    runtimeUnknown: ['启动器无法确认项目服务的状态。', '请稍候再试。如果仍然失败，请查看项目状态和 logs/project-launcher。'],
    stopped: ['项目尚未确认全部服务已停止。', '稍候再点击“停止应用”；仍然失败时，请检查 logs/project-launcher 和“项目状态”。'],
    attachment: ['文件未能添加为附件。', '检查文件大小和类型，重新选择文件，并等待上传完成后再发送。'],
    sessionTooLarge: ['回复超过会话存储上限，正文未保存。', '离开页面前复制未保存的内容，然后新建对话。已完成的请求在重试时不会重新执行。'],
    saveRejected: ['回复数据被存储服务拒绝，正文未保存。', '离开页面前复制未保存内容，并检查本地会话数据；最终状态保存成功时，真实请求结果会保留。'],
    damagedSave: ['此对话的待保存记录已损坏。', '请保留原文件，检查 data/agent-runtime/pending-saves。其他对话仍可使用。'],
    expiredReplay: ['这条请求已在对话中，其重试记录已过期。', '已保存的消息仍可查看。请发送一条新消息继续对话。'],
    stopUnconfirmed: ['此对话尚未确认停止，可能仍在执行。', '请等待或再次点击停止。其他对话可继续使用；此对话会保留占用，直到引擎确认结束。'],
    storage: ['项目无法保存或读取本地文件。', '检查磁盘空间和文件夹权限；关闭窗口前，请保留当前内容并重试保存。']
  }
};
const groups = {
  credentialSource: ['INVALID_CREDENTIAL_SOURCE','CREDENTIAL_SOURCE_NOT_FOUND','CREDENTIAL_SOURCE_UNREADABLE'],
  credentialSourceUnsupported: ['CREDENTIAL_SOURCE_UNSUPPORTED'],
  aiConfiguring: ['AI_CONFIGURING'], aiReload: ['AI_CONFIG_RELOAD_FAILED'], aiReloadUnsupported: ['AI_CONFIG_RELOAD_UNSUPPORTED'],
  frontendBuild: ['FRONTEND_BUILD_FAILED'],
  configurationModeInvalid: ['CONFIGURATION_MODE_INVALID'], configurationClosing: ['CONFIGURATION_CLOSING'], configurationRestart: ['CONFIGURATION_RESTART_FAILED'],
  configurationRuntimeUnavailable: ['AI_RUNTIME_CONFIGURATION_UNAVAILABLE'], configurationRuntimeFailed: ['AI_RUNTIME_CONFIGURATION_FAILED'],
  configurationMode: ['CONFIGURATION_MODE_CONFLICT'], aiOnly: ['AI_CONFIGURATION_ONLY'],
  auth: ['UNAUTHENTICATED','AUTH_REQUIRED','LOGIN_REQUIRED','LOGIN_FAILED','INVALID_API_KEY','TOKEN_EXPIRED','AUTHENTICATION_ERROR'],
  network: ['SERVICE_UNAVAILABLE','MANAGER_UNAVAILABLE','ECONNREFUSED','ENOTFOUND','ETIMEDOUT','NETWORK_ERROR','FETCH_FAILED','ENGINE_UNAVAILABLE','RUNTIME_RESTARTING'],
  credentials: ['INVALID_CREDENTIALS','UNSUPPORTED_AUTH','CREDENTIALS_TOO_LARGE','LOCAL_AUTH_UNREADABLE'],
  originChanged: ['KEY_ORIGIN_CHANGED'], credentialExists: ['CREDENTIAL_EXISTS'], missingAuth: ['LOCAL_AUTH_NOT_FOUND','LOCAL_API_NOT_FOUND'],
  grokAuth: ['GROK_AUTH_NOT_FOUND','GROK_AUTH_UNSUPPORTED','GROK_AUTH_REQUIRED'], grokExpired: ['GROK_AUTH_EXPIRED'],
  grokCli: ['GROK_CLI_NOT_FOUND','GROK_CLI_UNSUPPORTED'], grokApp: ['GROK_APP_UNSUPPORTED'], grokAgent: ['GROK_AGENT_ERROR'], grokStop: ['GROK_STOP_FAILED'],
  setup: ['PROJECT_SETTINGS_REQUIRED','PROJECT_RESTART_REQUIRED','PROJECT_FINALIZATION_REQUIRED','PROJECT_DIRECTORY_REQUIRED'],
  dependency: ['TOOL_UNAVAILABLE','TOOL_INSTALL_FAILED','TOOL_INTERRUPTED','SHARED_RUNTIME_INTERRUPTED','SHARED_RUNTIME_BUSY','SHARED_RUNTIME_INVALID','TOOL_NODE_REQUIRED','TOOL_TIMEOUT','UI_NOT_BUILT','UI_BUILD_FAILED','UI_BUILD_INTERRUPTED','DEPENDENCIES_MISSING','SPAWN_FAILED','ENOENT'],
  permission: ['INVALID_HOST','INVALID_ORIGIN','UNAUTHORIZED','FORBIDDEN','EACCES','EPERM','PROJECT_STORAGE_LOCATION'],
  conflict: ['KERNEL_CONFLICT'], kernel: ['KERNEL_INCOMPATIBLE','INVALID_KERNEL','KERNEL_INTEGRITY'],
  input: ['INVALID_RUNTIME_HOME','INVALID_RUNTIME_MODE'],
  damagedSave: ['SESSION_RECOVERY_REQUIRED'], expiredReplay: ['REQUEST_HISTORY_EXPIRED'], sessionTooLarge: ['SESSION_TOO_LARGE'], saveRejected: ['SESSION_SAVE_REJECTED'], stopUnconfirmed: ['STOP_UNCONFIRMED'],
  session: ['SESSION_NOT_FOUND','GROK_SESSION_UNAVAILABLE'], stopped: ['SERVICE_STOP_FAILED','STOP_UNAVAILABLE'],
  runtimeUnknown: ['RUNTIME_UNVERIFIED','DOCK_RUNTIME_UNVERIFIED'],
  storage: ['ENOSPC','EROFS','SESSION_SAVE_FAILED','WORKSPACE_UNAVAILABLE','LANGUAGE_SAVE_FAILED']
};
export function describeError(error, language = 'en') {
  const issue = error?.error || error;
  const code = typeof issue?.code === 'string' ? issue.code.slice(0,100) : '';
  const message = typeof issue === 'string' ? issue : typeof issue?.message === 'string' ? issue.message : '';
  const details = message.replace(/\b(Bearer\s+)[^\s"']+/gi, '$1[redacted]')
    .replace(/\b(?:sk-|sk-ant-)[A-Za-z0-9_-]{12,}/g, '[redacted]')
    .replace(/((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password)\s*[=:]\s*)[^\s,;&]+/gi, '$1[redacted]').slice(0,4000);
  let group = Object.keys(groups).find(name => groups[name].includes(code)) || 'unknown';
  if (group === 'unknown') {
    if (/Session does not exist/i.test(message)) group = 'session';
    else if (/refresh token|access token|authentication|invalid.*(?:key|token)|unauthenticated|sign in again|401/i.test(message)) group = 'auth';
    else if (/quota|rate.limit|credit|insufficient.balance|429/i.test(message)) group = 'quota';
    else if (/fetch|network|connection|Failed to connect/i.test(message)) group = 'network';
    else if (/Cross-site access denied/i.test(message)) group = 'permission';
    else if (/BUSY|IN_PROGRESS/.test(code)) group = 'busy';
    else if (/CHANGED|STALE|REVISION|CONFLICT/.test(code)) group = 'changed';
    else if (/ATTACHMENT|UPLOAD/.test(code)) group = 'attachment';
    else if (/INVALID|REQUIRED/.test(code)) group = 'input';
  }
  const [summary, action] = errorMessages[language === 'zh' ? 'zh' : 'en'][group];
  return { code, summary, action, details };
}

// Embed the exact shared classifier in standalone pages without remote scripts.
export function browserErrorSource() {
  const json=value=>JSON.stringify(value).replaceAll('<','\\u003c');
  return `const errorMessages=${json(errorMessages)},groups=${json(groups)};${describeError.toString()}`;
}
