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

/**
 * Builds a reusable LAN evaluator from CIDR ranges and excluded tunnel IPs.
 */
export function createNetworkEvaluator(config: Pick<AppConfig, "trustedLanCidrs" | "excludedIps">) {
  const blockList = new BlockList();
  for (const cidr of config.trustedLanCidrs) {
    const [rawNet, rawPrefix] = cidr.split("/");
    const netIp = normalizeIp(rawNet);
    const family = isIP(netIp);
    if (family === 4) {
      blockList.addSubnet(netIp, rawPrefix ? Number(rawPrefix) : 32, "ipv4");
    } else if (family === 6) {
      blockList.addSubnet(netIp, rawPrefix ? Number(rawPrefix) : 128, "ipv6");
    }
  }

  const excluded = new Set(config.excludedIps.map((ip) => normalizeIp(ip)));

  return function evaluateRequest(request: FastifyRequest): NetworkContext {
    const hasCloudflareHeader =
      Boolean(request.headers["cf-ray"]) || Boolean(request.headers["cf-connecting-ip"]);

    const xRealIpHeader = request.headers["x-real-ip"];
    const rawRealIp = Array.isArray(xRealIpHeader) ? xRealIpHeader[0] : xRealIpHeader;
    const clientIp = normalizeIp(rawRealIp) || normalizeIp(request.ip);

    if (hasCloudflareHeader || !clientIp || excluded.has(clientIp)) {
      return { clientIp, isLan: false };
    }

    const family = isIP(clientIp);
    if (family === 0) {
      return { clientIp, isLan: false };
    }

    const inTrustedSubnet = blockList.check(clientIp, family === 4 ? "ipv4" : "ipv6");
    return { clientIp, isLan: inTrustedSubnet };
  };
}
