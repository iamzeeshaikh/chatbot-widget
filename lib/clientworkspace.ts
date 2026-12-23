// Which dashboard this browser tab belongs to, read from the non-httpOnly
// `zee-auth` cookie (the same read WorkspaceChrome and ReplyBell make). Client
// only. Features ported for packaging + ZeeDesk ask `browserIsPackagingKind()`
// before rendering anything, so the sports dashboard renders exactly what it
// rendered before.

export type BrowserWorkspace = 'sports' | 'packaging' | 'zeedesk'

export function browserWorkspace(): BrowserWorkspace | null {
  try {
    if (typeof document === 'undefined') return null
    const raw = document.cookie.split('; ').find((c) => c.startsWith('zee-auth='))?.split('=')[1]
    if (!raw) return null
    const ws = JSON.parse(atob(decodeURIComponent(raw)))?.workspace
    return ws === 'sports' || ws === 'packaging' || ws === 'zeedesk' ? ws : null
  } catch {
    return null
  }
}

/** Packaging or ZeeDesk (never sports, never a signed-out tab). */
export function browserIsPackagingKind(): boolean {
  const ws = browserWorkspace()
  return ws === 'packaging' || ws === 'zeedesk'
}
