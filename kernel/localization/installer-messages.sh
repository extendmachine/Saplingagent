#!/bin/bash
# Pre-Node installer vocabulary. No external programs, writes or global state.
sapling_message() {
  case "$1" in
    shared_mode) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '共享环境模式应为 shared 或 portable。'; else printf '%s\n' 'Use shared or portable for SAPLING_RUNTIME_MODE.'; fi ;;
    shared_location) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' 'SAPLING_RUNTIME_HOME 必须是完整的绝对目录。'; else printf '%s\n' 'SAPLING_RUNTIME_HOME must be an absolute directory.'; fi ;;
    installer_001) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '用法：bash Saplingagent.sh [--lang en|zh] [--platform auto|macos|linux|windows] [install [--repair] | login [--device-auth] | configure [--no-open] | opencode | start [--no-open] | doctor | logout | kernel [status|check|update [--accept-risk]|restore ID]]'; else printf '%s\n' 'Usage: bash Saplingagent.sh [--lang en|zh] [--platform auto|macos|linux|windows] [install [--repair] | login [--device-auth] | configure [--no-open] | opencode | start [--no-open] | doctor | logout | kernel [status|check|update [--accept-risk]|restore ID]]'; fi ;;
    installer_002) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '不带参数运行即可选择语言并进入交互菜单。'; else printf '%s\n' 'Run without arguments to choose a language and open the interactive menu.'; fi; sapling_message android_usage ;;
    platform_fallback) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '未能识别系统，默认选用 Linux 安装程序。可用 --platform 选择运行环境。'; else printf '%s\n' 'Could not identify this system. Defaulting to the Linux installer. Use --platform to select your environment.'; fi ;;
    platform_invalid) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '环境无效。请用 --platform auto|macos|linux|windows 或 SAPLING_PLATFORM 设置环境。'; else printf '%s\n' 'Invalid platform. Set --platform auto|macos|linux|windows or SAPLING_PLATFORM.'; fi ;;
    linux_runtime) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "项目的 .runtime 必须为真实目录。"; else printf '%s\n' "The project .runtime must be a real directory."; fi ;;
    linux_flock) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "请安装 util-linux（需要 flock 命令）。"; else printf '%s\n' "Install util-linux for the flock command."; fi ;;
    linux_busy) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "另一个启动器占用了当前项目的 Node 安装锁。请稍后重试。"; else printf '%s\n' "Another launcher owns the Node installation lock for this project. Retry shortly."; fi ;;
    linux_node) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "请确认设备支持 glibc Linux $arch，运行 bash Saplingagent.sh install 安装 Node.js $version，或将该版本的官方 Node 和 npm 加入 PATH。"; else printf '%s\n' "Verify this device supports glibc Linux $arch. Run bash Saplingagent.sh install to prepare Node.js $version, or put that official Node/npm distribution on PATH."; fi ;;
    linux_downloading_node) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "正在下载 Linux $arch 的 Node.js $version 和 npm…"; else printf '%s\n' "Downloading Node.js $version and npm for Linux $arch…"; fi ;;
    linux_download_tools) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '请安装 curl、sha256sum、tar 和 gzip，再重试安装。'; else printf '%s\n' 'Install curl, sha256sum, tar and gzip, then retry installation.'; fi ;;
    linux_checksum) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' 'Linux Node 安装包的 SHA-256 校验失败，请检查网络并重试。'; else printf '%s\n' 'Linux Node archive SHA-256 verification failed. Check the connection and retry.'; fi ;;
    linux_portable_repair) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '便携 Node 目录已有无法使用的文件。请先将该目录移走备份，再重试安装。'; else printf '%s\n' 'The portable Node directory contains an unusable runtime. Move it aside as a backup and retry installation.'; fi ;;
    linux_device) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "Linux 需要 x64 或 ARM64 设备。"; else printf '%s\n' "Linux requires an x64 or ARM64 device."; fi ;;
    android_usage) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' 'Android Termux 用法：bash Saplingagent.sh [--lang en|zh] android {install [--repair]|start|configure|doctor}'; else printf '%s\n' 'Android Termux usage: bash Saplingagent.sh [--lang en|zh] android {install [--repair]|start|configure|doctor}'; fi ;;
    android_termux) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '请在 Android 的 Termux 主终端运行此命令。'; else printf '%s\n' 'Run this command in the Android Termux host terminal.'; fi ;;
    android_device) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '请使用支持 ARM64 的 Android 设备和 64 位 Termux。'; else printf '%s\n' 'Use an ARM64 Android device with 64-bit Termux.'; fi ;;
    android_project) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '请把项目解压到 Termux 的私有主目录（$HOME）；路径中不要使用冒号。'; else printf '%s\n' 'Extract the project into your private Termux home ($HOME) and use a path without a colon.'; fi ;;
    android_proot) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '请用 pkg install proot-distro 更新 PRoot-Distro，再运行 bash Saplingagent.sh android install。'; else printf '%s\n' 'Update PRoot-Distro with pkg install proot-distro, then run bash Saplingagent.sh android install.'; fi ;;
    android_install_first) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '请先运行 bash Saplingagent.sh android install。'; else printf '%s\n' 'Run bash Saplingagent.sh android install first.'; fi ;;
    installer_004) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '正在启动安装 / 修复，请查看下方执行结果…'; else printf '%s\n' 'Starting install / repair. Please wait for the result below…'; fi ;;
    installer_005) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "操作未完成（退出码 ${result}）。可以重试或选择服务诊断。"; else printf '%s\n' "Operation incomplete (exit ${result}). You can retry or choose Diagnostics."; fi ;;
    installer_006) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '安装 / 修复执行完成，应用源码与 Git 保留。'; else printf '%s\n' 'Install / repair finished. Application source and Git are preserved.'; fi ;;
    installer_007) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "  内核版本：$SAPLING_KERNEL_VERSION"; else printf '%s\n' "  Kernel version: $SAPLING_KERNEL_VERSION"; fi ;;
    installer_008) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '  内核版本：不可用'; else printf '%s\n' '  Kernel version: unavailable'; fi ;;
    installer_009) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '  1. 安装 / 修复依赖'; else printf '%s\n' '  1. Install / repair dependencies'; fi ;;
    installer_010) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '  2. 配置 AI 接口'; else printf '%s\n' '  2. Configure AI'; fi ;;
    installer_011) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '  3. 启动应用'; else printf '%s\n' '  3. Start app'; fi ;;
    installer_012) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '  4. 服务诊断'; else printf '%s\n' '  4. Diagnostics'; fi ;;
    installer_013) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '  6. 内核管理'; else printf '%s\n' '  6. Kernel management'; fi ;;
    installer_014) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '  9. 切换语言'; else printf '%s\n' '  9. Change language'; fi ;;
    installer_015) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '  0. 退出'; else printf '%s\n' '  0. Quit'; fi ;;
    installer_016) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '请输入 0、1、2、3、4、6 或 9。'; else printf '%s\n' 'Please enter 0, 1, 2, 3, 4, 6 or 9.'; fi ;;
    installer_017) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '项目存储必须使用普通的本地目录。'; else printf '%s\n' 'Project storage must use ordinary local directories.'; fi ;;
    installer_018) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "可用操作：install / login / start / doctor / logout / configure / opencode / kernel。"; else printf '%s\n' "Available actions: install / login / start / doctor / logout / configure / opencode / kernel."; fi ;;
    installer_019) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "此安装程序目前仅支持 macOS。"; else printf '%s\n' "This installer currently supports macOS only."; fi ;;
    installer_020) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "需要 macOS 13.5 或更高版本；当前版本：${SEED_OS_VERSION}。"; else printf '%s\n' "macOS 13.5 or later is required; current version: ${SEED_OS_VERSION}."; fi ;;
    installer_021) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "不支持的 Mac 架构：${SEED_MAC_ARCH}"; else printf '%s\n' "Unsupported Mac architecture:${SEED_MAC_ARCH}"; fi ;;
    installer_022) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "检测到设备：macOS ${SEED_OS_VERSION}，${SEED_MAC_ARCH}。自动选择对应项目运行环境。"; else printf '%s\n' "Detected device: macOS ${SEED_OS_VERSION}, ${SEED_MAC_ARCH}. Selecting matching project runtime."; fi ;;
    installer_023) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "kernel/config/macos.json 中的 Node 版本无效。"; else printf '%s\n' "Invalid Node version in kernel/config/macos.json."; fi ;;
    installer_024) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "项目内 Node 未安装或版本不符。请运行 bash Saplingagent.sh，先选择安装 / 更新。"; else printf '%s\n' "Project-local Node is not installed or has a different version. Open Saplingagent.sh and choose Install / update first."; fi ;;
    installer_025) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "另一个共享 Node 安装正在进行。请等待；若安装已中断，按下方锁位置检查后重试。"; else printf '%s\n' "Another shared Node installation is in progress. Wait; if interrupted, inspect the reported lock before retrying."; fi ;;
    installer_026) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '请先完成正在进行的内核／启动操作，再安装 Node。'; else printf '%s\n' 'Finish the active kernel/start operation before installing Node.'; fi ;;
    installer_027) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "正在从 Node.js 官方网站安装项目内 Node ${SEED_NODE_VERSION}（${SEED_MAC_ARCH}）…"; else printf '%s\n' "Installing project-local Node ${SEED_NODE_VERSION} (${SEED_MAC_ARCH}) from the official Node.js website…"; fi ;;
    installer_028) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "官方校验清单中没有所需 Node 文件，本次未安装。"; else printf '%s\n' "The official checksum list does not contain the requested Node file; nothing was installed."; fi ;;
    installer_029) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '下载的 Node 架构与当前设备不匹配。'; else printf '%s\n' 'Downloaded Node architecture does not match this device.'; fi ;;
    installer_030) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' '操作或参数无效。请运行 bash Saplingagent.sh --help。'; else printf '%s\n' 'Invalid action/flag. Run bash Saplingagent.sh --help.'; fi ;;
    installer_031) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "缺少 $SAPLING_WINDOWS_TOOL。请使用 https://gitforwindows.org/ 提供的 Git Bash。"; else printf '%s\n' "Missing $SAPLING_WINDOWS_TOOL. Use Git Bash from https://gitforwindows.org/."; fi ;;
    installer_032) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "正在启动 Windows ${SAPLING_WINDOWS_ACTION}（PowerShell / winpty）…"; else printf '%s\n' "Starting Windows $SAPLING_WINDOWS_ACTION (PowerShell / winpty)..."; fi ;;
    installer_033) if [ "${SAPLING_LANG:-en}" = zh ]; then printf '%s\n' "正在启动 Windows ${SAPLING_WINDOWS_ACTION}（PowerShell）…"; else printf '%s\n' "Starting Windows $SAPLING_WINDOWS_ACTION (PowerShell)..."; fi ;;
    *) printf '%s\n' "$1" ;;
  esac
}
