export interface ParsedHilogLine {
  raw: string
  date: string
  time: string
  pid: string
  tid: string
  level: string
  source: string
  message: string
  valid: boolean
}

/**
 * 解析 hilog 文本格式：
 * 12-20 20:26:57.841   846 10929 W C02160/hiaiserver/RUNTIME: message
 * 不符合格式的行原样保留在 raw 中，方便导出和排查。
 */
export function parseHilogLine(raw: string): ParsedHilogLine {
  const match = /^(\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s+(\d+)\s+(\d+)\s+([DIWEF])\s+(.*)$/.exec(raw)
  if (!match) {
    return {
      raw,
      date: '',
      time: '',
      pid: '',
      tid: '',
      level: '?',
      source: '',
      message: raw,
      valid: false
    }
  }
  const rest = match[6]
  const separator = rest.indexOf(': ')
  const source = separator >= 0 ? rest.slice(0, separator) : rest
  const message = separator >= 0 ? rest.slice(separator + 2) : ''
  return {
    raw,
    date: match[1],
    time: match[2],
    pid: match[3],
    tid: match[4],
    level: match[5],
    source,
    message,
    valid: true
  }
}

export function hilogTimestamp(line: ParsedHilogLine): string {
  return line.date ? `${line.date} ${line.time}` : ''
}
