import https from 'node:https'
import net from 'node:net'
import { HttpsProxyAgent } from 'https-proxy-agent'
import type { ProxyItem } from '#shared/types/proxy'

/**
 * Fast health-checker for an individual ProxyItem.
 * Uses lightweight network sockets / HTTP agents to test latency and verify egress IP.
 */
export function testProxyItem(proxy: ProxyItem, timeoutMs = 6000): Promise<ProxyItem> {
  if (proxy.protocol === 'socks5') {
    return testSocks5Proxy(proxy, timeoutMs)
  }
  return testHttpProxy(proxy, timeoutMs)
}

function testHttpProxy(proxy: ProxyItem, timeoutMs: number): Promise<ProxyItem> {
  return new Promise((resolve) => {
    const start = Date.now()
    let resolved = false

    const safeResolve = (status: 'working' | 'dead', egressIp?: string, error?: string) => {
      if (resolved) return
      resolved = true
      resolve({
        ...proxy,
        status,
        latencyMs: Date.now() - start,
        egressIp,
        error,
        lastChecked: Date.now(),
      })
    }

    const timer = setTimeout(() => {
      safeResolve('dead', undefined, `Connection timed out after ${timeoutMs}ms`)
    }, timeoutMs)

    try {
      const authSegment = proxy.auth
        ? `${encodeURIComponent(proxy.auth.username)}:${encodeURIComponent(proxy.auth.password)}@`
        : ''
      const proxyUrl = `${proxy.protocol}://${authSegment}${proxy.host}:${proxy.port}`
      const agent = new HttpsProxyAgent(proxyUrl)

      const req = https.get(
        'https://api.ipify.org?format=json',
        {
          agent,
          timeout: timeoutMs,
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          },
        },
        (res) => {
          let body = ''
          res.on('data', (chunk) => {
            body += chunk
          })
          res.on('end', () => {
            clearTimeout(timer)
            if (res.statusCode === 200) {
              try {
                const data = JSON.parse(body)
                safeResolve('working', data.ip || body.trim().slice(0, 45))
              } catch {
                safeResolve('working', body.trim().slice(0, 45))
              }
            } else {
              safeResolve('dead', undefined, `Proxy returned HTTP ${res.statusCode}`)
            }
          })
        },
      )

      req.on('error', (err: any) => {
        clearTimeout(timer)
        safeResolve('dead', undefined, err.code || err.message || 'Proxy connection failed')
      })

      req.on('timeout', () => {
        req.destroy()
        clearTimeout(timer)
        safeResolve('dead', undefined, `Socket timed out after ${timeoutMs}ms`)
      })
    } catch (err: any) {
      clearTimeout(timer)
      safeResolve('dead', undefined, err.message || 'Failed to initialize proxy request')
    }
  })
}

function testSocks5Proxy(proxy: ProxyItem, timeoutMs: number): Promise<ProxyItem> {
  return new Promise((resolve) => {
    const start = Date.now()
    let resolved = false

    const safeResolve = (status: 'working' | 'dead', egressIp?: string, error?: string) => {
      if (resolved) return
      resolved = true
      socket.destroy()
      resolve({
        ...proxy,
        status,
        latencyMs: Date.now() - start,
        egressIp,
        error,
        lastChecked: Date.now(),
      })
    }

    const timer = setTimeout(() => {
      safeResolve('dead', undefined, `SOCKS5 connection timed out after ${timeoutMs}ms`)
    }, timeoutMs)

    const socket = net.connect(proxy.port, proxy.host)
    socket.setTimeout(timeoutMs)

    socket.on('connect', () => {
      // Send SOCKS5 greeting
      if (proxy.auth) {
        socket.write(Buffer.from([0x05, 0x02, 0x00, 0x02]))
      } else {
        socket.write(Buffer.from([0x05, 0x01, 0x00]))
      }
    })

    socket.once('data', (data) => {
      if (data.length >= 2 && data[0] === 0x05) {
        if (data[1] === 0x00) {
          // Accepted without auth
          clearTimeout(timer)
          safeResolve('working', proxy.host)
        } else if (data[1] === 0x02 && proxy.auth) {
          // Send user/pass auth subnegotiation
          const uBuf = Buffer.from(proxy.auth.username)
          const pBuf = Buffer.from(proxy.auth.password)
          const authMsg = Buffer.concat([
            Buffer.from([0x01, uBuf.length]),
            uBuf,
            Buffer.from([pBuf.length]),
            pBuf,
          ])
          socket.write(authMsg)
          socket.once('data', (authRes) => {
            clearTimeout(timer)
            if (authRes.length >= 2 && authRes[1] === 0x00) {
              safeResolve('working', proxy.host)
            } else {
              safeResolve('dead', undefined, 'SOCKS5 authentication failed')
            }
          })
        } else if (data[1] === 0xff) {
          clearTimeout(timer)
          safeResolve('dead', undefined, 'No acceptable authentication method for SOCKS5')
        } else {
          clearTimeout(timer)
          safeResolve('dead', undefined, 'SOCKS5 handshake rejected')
        }
      } else {
        clearTimeout(timer)
        safeResolve('dead', undefined, 'Target is not a valid SOCKS5 proxy')
      }
    })

    socket.on('error', (err: any) => {
      clearTimeout(timer)
      safeResolve('dead', undefined, err.code || err.message || 'SOCKS5 connection refused')
    })

    socket.on('timeout', () => {
      clearTimeout(timer)
      safeResolve('dead', undefined, `Socket timed out after ${timeoutMs}ms`)
    })
  })
}

/**
 * Validates a batch of proxies with bounded concurrency.
 */
export async function testProxyPool(
  proxies: ProxyItem[],
  concurrency = 10,
  timeoutMs = 6000,
  onProgress?: (tested: number, total: number, item: ProxyItem) => void,
): Promise<ProxyItem[]> {
  if (proxies.length === 0) return []

  const queue = [...proxies]
  const results: ProxyItem[] = []
  let completed = 0

  const worker = async () => {
    while (queue.length > 0) {
      const item = queue.shift()
      if (!item) break
      const tested = await testProxyItem(item, timeoutMs)
      results.push(tested)
      completed++
      onProgress?.(completed, proxies.length, tested)
    }
  }

  const workerCount = Math.min(concurrency, proxies.length)
  const workers = Array.from({ length: workerCount }, () => worker())
  await Promise.all(workers)

  return results
}
