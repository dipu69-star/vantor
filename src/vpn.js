'use strict';
/*
 * VPN Gate (https://www.vpngate.net/api/iphone/) parsing + manual
 * proxy validation. Pure functions for unit tests; main.js owns the
 * fetch, the OpenVPN process and session.setProxy.
 *
 * The API returns CSV wrapped in *vpn_servers ... * markers:
 * #HostName,IP,Score,Ping,Speed,CountryLong,CountryShort,
 * NumVpnSessions,Uptime,TotalUsers,TotalTraffic,LogType,Operator,
 * Message,OpenVPN_ConfigData_Base64
 * Operator/Message may contain commas, so the config is always the
 * LAST field and the first 13 fields are positional.
 */
function parseVpnGateCsv(text) {
  const servers = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('*') || line.startsWith('#')) continue;
    const f = line.split(',');
    if (f.length < 15) continue;
    const configBase64 = f[f.length - 1].trim();
    if (!/^[A-Za-z0-9+/=]+$/.test(configBase64) || configBase64.length < 100) continue;
    const ip = f[1].trim();
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) continue;
    servers.push({
      id: f[0].trim() + '|' + ip,
      hostName: f[0].trim(),
      ip,
      score: Number(f[2]) || 0,
      ping: Number(f[3]) || 0,
      speed: Number(f[4]) || 0, // bits per second
      country: f[5].trim(),
      countryShort: f[6].trim(),
      sessions: Number(f[7]) || 0,
      uptime: Number(f[8]) || 0,
      logType: f[11].trim(),
      operator: f.slice(12, -2).join(',').trim(),
      configBase64
    });
  }
  servers.sort((a, b) => b.speed - a.speed);
  return servers;
}

function publicServer(s) {
  const { configBase64, ...rest } = s;
  return rest;
}

/* Manual proxy entered by the user. Returns {ok, proxy} or
 * {ok:false, error}. Only socks5/http with a plain host and port —
 * no credentials in the rule (Electron proxyRules cannot carry them
 * safely here). */
function validateProxy(input) {
  const mode = String((input && input.mode) || 'off').toLowerCase();
  if (mode === 'off' || mode === 'direct') {
    return { ok: true, proxy: { mode: 'off', host: '', port: 0 } };
  }
  if (mode !== 'socks5' && mode !== 'http') {
    return { ok: false, error: 'Choose SOCKS5 or HTTP.' };
  }
  const host = String((input && input.host) || '').trim().toLowerCase();
  const port = Number(input && input.port);
  if (!/^[a-z0-9.-]+$/.test(host) || host.startsWith('.') || host.includes('..')) {
    return { ok: false, error: 'Enter a valid proxy host (name or IP, no scheme).' };
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, error: 'Enter a port between 1 and 65535.' };
  }
  return { ok: true, proxy: { mode, host, port } };
}

function proxyRules(proxy) {
  if (!proxy || proxy.mode === 'off') return null;
  return proxy.mode + '://' + proxy.host + ':' + proxy.port;
}

module.exports = { parseVpnGateCsv, publicServer, validateProxy, proxyRules };
