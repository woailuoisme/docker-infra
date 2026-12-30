import { styleText } from 'node:util';

const useColor = process.env.FORCE_COLOR === '1' || (process.stdout.isTTY && !process.env.NO_COLOR);

/**
 * 按终端能力输出 ANSI 样式文本
 * @param {string|string[]} format 样式名
 * @param {string} text 文本
 */
export function color(format, text) {
  return useColor ? styleText(format, text) : text;
}

const LEVEL_STYLES = {
  info: tag => color(['green', 'bold'], tag),
  warn: tag => color(['yellow', 'bold'], tag),
  error: tag => color(['red', 'bold'], tag),
  cmd: tag => color(['cyan', 'bold'], tag),
  event: tag => color(['magenta', 'bold'], tag),
  init: tag => color(['bgCyan', 'black', 'bold'], ` ${tag} `)
};

/**
 * 统一控制台日志输出 (带时间戳与色彩标签)
 * @param {'info'|'warn'|'error'|'cmd'|'event'|'init'} level 日志级别
 * @param {string} tag 标签前缀，例如 [INIT], [CONNECT], [TELEMETRY]
 * @param {string} message 日志文本
 */
export function log(level, tag, message) {
  const now = new Date();
  const dateStr = now.toLocaleString('zh-CN', { hour12: false }).replace(/\//g, '-');
  const timestamp = color('gray', `[${dateStr}]`);
  const colorizer = LEVEL_STYLES[level] || (t => color('white', t));

  console.log(`${timestamp} ${colorizer(tag)} ${message}`);
}
