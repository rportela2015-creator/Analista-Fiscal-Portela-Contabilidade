import net from 'node:net';

export interface ValidacaoCallbackUrlResult {
  valida: boolean;
  motivo?: string;
  url?: URL;
}

const HOSTNAMES_BLOQUEADOS = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'host.docker.internal',
  'gateway.docker.internal',
  'metadata.google.internal',
  'metadata.google',
  'metadata',
  'postgres',
  'mcm-postgres',
  'mcm-web',
  'mcm-web-server',
  'ollama',
]);

const SUFIXOS_INTERNOS = ['.localhost', '.local', '.internal', '.localdomain', '.home.arpa'];

function isPrivateOrReservedIpv4(octets: number[]): boolean {
  if (octets.length !== 4 || octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
    return true;
  }
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8 (this network)
  if (a === 10) return true; // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 0 && octets[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && octets[2] === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmark)
  if (a === 198 && b === 51 && octets[2] === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && octets[2] === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

function parseIpv4Suspeito(hostname: string): number[] | null {
  if (net.isIPv4(hostname)) {
    return hostname.split('.').map((p) => Number(p));
  }
  // Bloqueia formas alternativas de IPv4 (decimal puro, hex 0x7f000001, octal 0177.0.0.1)
  if (/^\d+$/.test(hostname) || /^0x[0-9a-f]+$/i.test(hostname)) {
    const val = Number(hostname);
    if (!Number.isFinite(val) || val < 0 || val > 0xffffffff) return [0, 0, 0, 0];
    return [(val >>> 24) & 255, (val >>> 16) & 255, (val >>> 8) & 255, val & 255];
  }
  if (/^(0x[0-9a-f]+|0[0-7]+|\d+)(\.(0x[0-9a-f]+|0[0-7]+|\d+)){1,3}$/i.test(hostname)) {
    return [127, 0, 0, 1];
  }
  return null;
}

function isPrivateOrReservedIpv6(hostSemColchetes: string): boolean {
  const lower = hostSemColchetes.toLowerCase().split('%')[0];
  if (lower === '::' || lower === '::1' || lower === '0:0:0:0:0:0:0:0' || lower === '0:0:0:0:0:0:0:1') {
    return true;
  }
  if (lower.startsWith('::ffff:')) {
    const v4Part = lower.slice('::ffff:'.length);
    if (net.isIPv4(v4Part)) {
      return isPrivateOrReservedIpv4(v4Part.split('.').map(Number));
    }
    const hexMatch = v4Part.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (hexMatch) {
      const hi = parseInt(hexMatch[1], 16);
      const lo = parseInt(hexMatch[2], 16);
      return isPrivateOrReservedIpv4([(hi >> 8) & 255, hi & 255, (lo >> 8) & 255, lo & 255]);
    }
    return true;
  }

  // Primeiro hextet para checar fc00::/7 (ULA), fe80::/10 (link-local), ff00::/8 (multicast), ::/128
  const firstSegment = lower.split(':')[0];
  if (firstSegment) {
    const firstHextet = parseInt(firstSegment, 16);
    if (!Number.isNaN(firstHextet)) {
      if ((firstHextet & 0xfe00) === 0xfc00) return true; // fc00::/7
      if ((firstHextet & 0xffc0) === 0xfe80) return true; // fe80::/10
      if ((firstHextet & 0xff00) === 0xff00) return true; // ff00::/8
    }
  }
  return false;
}

/**
 * Valida URLs de callback outbound contra SSRF.
 * Bloqueia protocolos inseguros, credenciais embutidas, loopback, endereços privados,
 * link-local (metadados em nuvem) e nomes de serviços internos da stack Docker.
 */
export function validarCallbackUrlSegura(rawUrl: string): ValidacaoCallbackUrlResult {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valida: false, motivo: 'callbackUrl deve ser uma string não vazia.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valida: false, motivo: 'callbackUrl inválida: formato de URL malformado.' };
  }

  if (parsed.username || parsed.password) {
    return { valida: false, motivo: 'callbackUrl com credenciais embutidas não é permitida.' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!host) {
    return { valida: false, motivo: 'callbackUrl inválida: hostname ausente.' };
  }

  if (
    HOSTNAMES_BLOQUEADOS.has(host) ||
    host.startsWith('rtc-') ||
    SUFIXOS_INTERNOS.some((s) => host.endsWith(s))
  ) {
    return {
      valida: false,
      motivo: `callbackUrl bloqueada por proteção anti-SSRF: host interno ou reservado (${host}).`,
    };
  }

  const ipv4Octets = parseIpv4Suspeito(host);
  if (ipv4Octets) {
    if (isPrivateOrReservedIpv4(ipv4Octets)) {
      return {
        valida: false,
        motivo: `callbackUrl bloqueada por proteção anti-SSRF: endereço IPv4 privado, loopback ou reservado (${host}).`,
      };
    }
  } else if (net.isIPv6(host) || host.includes(':')) {
    if (isPrivateOrReservedIpv6(host)) {
      return {
        valida: false,
        motivo: `callbackUrl bloqueada por proteção anti-SSRF: endereço IPv6 loopback, link-local ou privado (${host}).`,
      };
    }
  } else if (!host.includes('.')) {
    return {
      valida: false,
      motivo: `callbackUrl bloqueada por proteção anti-SSRF: hostname interno sem domínio qualificado (${host}).`,
    };
  }

  const allowHttpDev =
    process.env.NODE_ENV !== 'production' &&
    process.env.ALLOW_HTTP_WEBHOOK_CALLBACK === 'true';

  if (parsed.protocol !== 'https:' && !(allowHttpDev && parsed.protocol === 'http:')) {
    return {
      valida: false,
      motivo: `callbackUrl bloqueada: protocolo "${parsed.protocol}" não permitido (exigido https:).`,
    };
  }

  return { valida: true, url: parsed };
}
