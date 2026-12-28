import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/**
 * `fetch` for addresses people send in: public ones only. Anybody can sign up,
 * so a "link" may be an attempt to have this server read something only it can
 * reach. Redirects are followed one by one, because each could lead there.
 */
const inside = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3],
] as const) {
  inside.addSubnet(net, bits, "ipv4");
}
for (const [net, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) {
  inside.addSubnet(net, bits, "ipv6");
}

const isInside = (ip: string) => inside.check(ip, isIP(ip) === 6 ? "ipv6" : "ipv4");

async function isPublic(url: URL): Promise<boolean> {
  if (!/^https?:$/.test(url.protocol)) return false;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const found = isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  return found.length > 0 && !found.some(isInside);
}

const MAX_REDIRECTS = 8;

/** Throws, like fetch, when there is no way there. */
export async function fetchPublic(
  address: string,
  init: Omit<RequestInit, "redirect" | "method" | "body">
): Promise<Response> {
  let url = new URL(address);
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    if (!(await isPublic(url))) throw new Error("not a public address");
    const res = await fetch(url, { ...init, redirect: "manual" });
    const next = res.status >= 300 && res.status < 400 && res.headers.get("location");
    if (!next) return res;
    await res.body?.cancel();
    url = new URL(next, url);
  }
  throw new Error("too many redirects");
}
