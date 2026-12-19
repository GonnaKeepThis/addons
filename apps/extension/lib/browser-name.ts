/** "Firefox on Mac": how this browser is named to the user, in link codes and the devices list. */
export function browserName(): string {
  const ua = navigator.userAgent;
  const name = /Firefox\//.test(ua)
    ? "Firefox"
    : /Edg\//.test(ua)
      ? "Edge"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : "a browser";
  const os = /Mac OS X/.test(ua)
    ? "Mac"
    : /Windows/.test(ua)
      ? "Windows"
      : /Android/.test(ua)
        ? "Android"
        : /Linux/.test(ua)
          ? "Linux"
          : "";
  return os ? `${name} on ${os}` : name;
}
