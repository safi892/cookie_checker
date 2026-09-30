export type ProxyProtocol = 'http' | 'https' | 'socks5' | 'socks4'

export type ProxyStatus = 'untested' | 'testing' | 'working' | 'dead'

export interface ProxyAuth {
  username: string
  password: string
}

export interface ProxyItem {
  id: string
  raw: string
  protocol: ProxyProtocol
  host: string
  port: number
  auth?: ProxyAuth
  server: string // e.g. "http://1.2.3.4:8080"
  fullUrl: string // e.g. "http://user:pass@1.2.3.4:8080"
  status: ProxyStatus
  latencyMs?: number
  egressIp?: string
  error?: string
  lastChecked?: number
}

export interface ProxyPoolState {
  enabled: boolean
  proxies: ProxyItem[]
  workingOnly: boolean
}
