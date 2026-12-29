/** How the installed app answers what only a phone does: a link that opens it, and back. */

const SCREEN = /^tawallahabusiness:\/\/open\/(requests\/[A-Za-z0-9_-]+|tasks|notifications)$/

/**
 * The screen a link may open. Only these are followed: a link can come from anyone, so it cannot
 * carry a code, a query or any other path.
 */
export function routeFromLink(link: string) {
  const screen = SCREEN.exec(link)?.[1]
  return screen ? `#/${screen}` : null
}

export function goBack(at: {
  openDialog: HTMLElement | null
  canGoBack: boolean
  back: () => void
  leave: () => void
}) {
  // The same event Escape sends, so the dialog closes the way it does on the web.
  if (at.openDialog) at.openDialog.dispatchEvent(new Event('cancel', { cancelable: true }))
  else if (at.canGoBack) at.back()
  else at.leave()
}
