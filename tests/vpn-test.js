'use strict';
/* VPN Gate parse + proxy validation tests: node tests/vpn-test.js
 * Fixture mirrors the live https://www.vpngate.net/api/iphone/
 * format (verified 2026-12-12: *vpn_servers wrapper, # header,
 * operator text containing commas, base64 config as last field). */
const assert = require('assert');
const vpn = require('../src/vpn');

const cfg = Buffer.from('client\ndev tun\nremote 1.2.3.4 443\n' + 'x'.repeat(200))
  .toString('base64');
const csv = [
  '*vpn_servers',
  '#HostName,IP,Score,Ping,Speed,CountryLong,CountryShort,NumVpnSessions,Uptime,TotalUsers,TotalTraffic,LogType,Operator,Message,OpenVPN_ConfigData_Base64',
  'public-vpn-197,219.100.37.211,2909104,14,327302409,Japan,JP,105,4254976220,16478299,823326693371626,2weeks,Daiyuu Nobori_ Japan. Academic Use Only.,,' + cfg,
  'vpn-slow,203.0.113.9,100,180,5000000,France,FR,3,1000,10,20,2weeks,Someone,,',
  'bad-ip,not-an-ip,1,1,999999999,Nowhere,NW,1,1,1,1,2weeks,X,,' + cfg,
  '*'
].join('\r\n');

const servers = vpn.parseVpnGateCsv(csv);
assert.strictEqual(servers.length, 1, 'rows without config / bad IP dropped');
const s = servers[0];
assert.strictEqual(s.country, 'Japan');
assert.strictEqual(s.countryShort, 'JP');
assert.strictEqual(s.ping, 14);
assert.strictEqual(s.speed, 327302409);
assert.strictEqual(s.sessions, 105);
assert.strictEqual(s.configBase64, cfg);
assert.ok(!('configBase64' in vpn.publicServer(s)), 'config not sent to renderer list');
assert.deepStrictEqual(vpn.parseVpnGateCsv(''), []);

assert.deepStrictEqual(vpn.validateProxy({ mode: 'off' }),
  { ok: true, proxy: { mode: 'off', host: '', port: 0 } });
const ok = vpn.validateProxy({ mode: 'socks5', host: '127.0.0.1', port: '1080' });
assert.strictEqual(ok.ok, true);
assert.strictEqual(vpn.proxyRules(ok.proxy), 'socks5://127.0.0.1:1080');
assert.strictEqual(vpn.validateProxy({ mode: 'http', host: 'bad host!', port: 8080 }).ok, false);
assert.strictEqual(vpn.validateProxy({ mode: 'http', host: 'proxy.example', port: 99999 }).ok, false);
assert.strictEqual(vpn.validateProxy({ mode: 'socks4', host: 'x.example', port: 1 }).ok, false);
assert.strictEqual(vpn.proxyRules({ mode: 'off' }), null);

console.log('vpn tests passed');

const free = vpn.parseFreeProxies({ proxies: [
  { ip: '1.2.3.4', port: 1080, alive: true, timeout: 200, uptime: 90,
    ip_data: { country: 'Germany', countryCode: 'DE', city: 'Berlin' } },
  { ip: '5.6.7.8', port: 1080, alive: true, timeout: 100, uptime: 80,
    ip_data: { country: 'Germany', countryCode: 'DE' } },
  { ip: 'bad', port: 1080, alive: true, timeout: 50, ip_data: {} },
  { ip: '9.9.9.9', port: 1080, alive: false, timeout: 10, ip_data: {} }
]});
assert.strictEqual(free.length, 2);
assert.strictEqual(free[0].ip, '5.6.7.8', 'fastest first');
assert.deepStrictEqual(vpn.groupByCountry(free),
  [{ country: 'Germany', countryShort: 'DE', count: 2, bestPing: 100 }]);
console.log('free vpn tests passed');
