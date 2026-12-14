import { BlockList, isIP } from "node:net";
import type { FastifyRequest } from "fastify";
import type { AppConfig } from "../config.js";

export interface NetworkContext {
  clientIp: string;
  isLan: boolean;
}

/**
 * Strips IPv6-mapped IPv4 prefix (::ffff:) and trims whitespace.
 */
export function normalizeIp(rawIp: string | undefined): string {
  if (!rawIp) return "";
  const cleaned = rawIp.trim();
  if (cleaned.startsWith("::ffff:")) {
    return cleaned.slice(7);
  }
  return cleaned;
}

function addCidrsToBlockList(blockList: BlockList, cidrs: string[]) {
  for (const cidr of cidrs) {
    const [rawNet, rawPrefix] = cidr.split("/");
    const netIp = normalizeIp(rawNet);
    const family = isIP(netIp);
    if (family === 4) {
      blockList.addSubnet(netIp, rawPrefix ? Number(rawPrefix) : 32, "ipv4");
    } else if (family === 6) {
      blockList.addSubnet(netIp, rawPrefix ? Number(rawPrefix) : 128, "ipv6");
    }
  }
}

function getHeaderString(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Builds a reusable LAN evaluator from CIDR ranges, trusted proxy CIDRs, and excluded tunnel IPs.
 */
export function createNetworkEvaluator(
  config: Pick<AppConfig, "trustedLanCidrs" | "trustedProxyCidrs" | "excludedIps">
) {
  const lanBlockList = new BlockList();
  addCidrsToBlockList(lanBlockList, config.trustedLanCidrs);

  const proxyBlockList = new BlockList();
  addCidrsToBlockList(proxyBlockList, config.trustedProxyCidrs);

  const excluded = new Set(config.excludedIps.map((ip) => normalizeIp(ip)));

  return function evaluateRequest(request: FastifyRequest): NetworkContext {
    const socketIp = normalizeIp(request.socket?.remoteAddress) || normalizeIp(request.ip);
    const socketFamily = isIP(socketIp);
    const isTrustedProxy =
      socketFamily !== 0 && proxyBlockList.check(socketIp, socketFamily === 4 ? "ipv4" : "ipv6");

    const hasCloudflareHeader =
      Boolean(request.headers["cf-ray"]) || Boolean(request.headers["cf-connecting-ip"]);

    if (hasCloudflareHeader) {
      const cfIpRaw = normalizeIp(getHeaderString(request.headers["cf-connecting-ip"]));
      const cfIp = isIP(cfIpRaw) !== 0 ? cfIpRaw : socketIp;
      return { clientIp: cfIp, isLan: false };
    }

    const xRealIp = normalizeIp(getHeaderString(request.headers["x-real-ip"]));
    const clientIp = isTrustedProxy && xRealIp && isIP(xRealIp) !== 0 ? xRealIp : socketIp;

    if (!clientIp || excluded.has(clientIp)) {
      return { clientIp, isLan: false };
    }

    const family = isIP(clientIp);
    if (family === 0) {
      return { clientIp, isLan: false };
    }

    const inTrustedSubnet = lanBlockList.check(clientIp, family === 4 ? "ipv4" : "ipv6");
    return { clientIp, isLan: inTrustedSubnet };
  };
}
