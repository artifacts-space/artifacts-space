/** True for a browser's user agent on an Apple system (Mac, iPhone, iPad), where shortcuts use ⌘ and ⌥. */
export function isAppleUserAgent(userAgent: string): boolean {
  return /Mac|iPhone|iPad|iPod/u.test(userAgent);
}
