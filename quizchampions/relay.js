/* Quiz Champions – anslutning över internet via en öppen MQTT-förmedlare (reserv till WebRTC).
 *
 * WebRTC (PeerJS) pratar direkt mellan mobilen och storskärmen. Det fungerar oftast, men vissa mobilnät,
 * jobb- och skolnät stoppar direktkopplingen. Då går trafiken i stället via en öppen MQTT-förmedlare över
 * vanlig krypterad WebSocket (wss://) – det kommer igenom alla nät, och ingen behöver konto.
 *
 * Gränssnittet härmar PeerJS DataConnection: conn.open, conn.send(obj), conn.close(), conn.on('open'|'data'|'close'|'error').
 *
 * Ämnen: qchamp1/<pin>/info  (kvar hos förmedlaren medan rummet finns, töms om värden försvinner)
 *        qchamp1/<pin>/h      (till värden:  "<rid>|<json>"  eller "<rid>|\u0001join" / "\u0001leave")
 *        qchamp1/<pin>/c/<rid> (till en mobil: json eller "\u0001ok" / "\u0001close")
 */
'use strict';
(function () {
  let BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://mqtt.eclipseprojects.io:443/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];
  // för tester: localStorage qk_brokers = ["ws://127.0.0.1:8883"]
  try { const o = JSON.parse(localStorage.getItem('qk_brokers') || 'null'); if (Array.isArray(o) && o.length) BROKERS = o; } catch (e) { }
  const PFX = 'qchamp1/';
  const T = (pin, t) => PFX + pin + '/' + t;
  const rid = () => Math.random().toString(36).slice(2, 8) + Math.random().toString(36).slice(2, 6);

  /* ---------- liten MQTT 3.1.1-klient (QoS 0) över WebSocket ---------- */
  const te = new TextEncoder(), td = new TextDecoder();
  const mqStr = s => { const b = typeof s === 'string' ? te.encode(s) : s; const o = new Uint8Array(2 + b.length); o[0] = b.length >> 8; o[1] = b.length & 255; o.set(b, 2); return o; };
  function mqPkt(type, parts) {
    let n = 0; for (const p of parts) n += p.length;
    const len = []; let x = n; do { let d = x % 128; x = Math.floor(x / 128); if (x > 0) d |= 128; len.push(d); } while (x > 0);
    const o = new Uint8Array(1 + len.length + n); o[0] = type; o.set(len, 1);
    let i = 1 + len.length; for (const p of parts) { o.set(p, i); i += p.length; }
    return o;
  }
  class Mqtt {
    constructor(url, will) {
      this.onmsg = this.onopen = this.onclose = null; this.open = false; this.dead = false; this.buf = new Uint8Array(0); this.pid = 1;
      this.id = 'qc' + rid();
      try { this.ws = new WebSocket(url, ['mqtt']); } catch (e) { setTimeout(() => this._closed(), 0); return; }
      this.ws.binaryType = 'arraybuffer';
      this.ws.onopen = () => {
        let flags = 0x02; const pay = [mqStr(this.id)];
        if (will) { flags |= 0x04 | (will.retain ? 0x20 : 0); pay.push(mqStr(will.topic), mqStr(te.encode(will.payload))); }
        this.ws.send(mqPkt(0x10, [mqStr('MQTT'), new Uint8Array([4, flags, 0, 30]), ...pay]));
      };
      this.ws.onmessage = e => this._data(new Uint8Array(e.data));
      this.ws.onclose = this.ws.onerror = () => this._closed();
    }
    _closed() { if (this.dead) return; this.dead = true; this.open = false; clearInterval(this.ping); try { this.ws && this.ws.close(); } catch (e) { } if (this.onclose) this.onclose(); }
    _data(chunk) {
      const b = new Uint8Array(this.buf.length + chunk.length); b.set(this.buf); b.set(chunk, this.buf.length); this.buf = b;
      while (this.buf.length >= 2) {
        let mul = 1, len = 0, i = 1, d;
        do { if (i >= this.buf.length) return; d = this.buf[i++]; len += (d & 127) * mul; mul *= 128; } while (d & 128);
        if (this.buf.length < i + len) return;
        const h = this.buf[0], body = this.buf.subarray(i, i + len);
        this.buf = this.buf.slice(i + len);
        const t = h >> 4;
        if (t === 2) { // CONNACK
          if (body[1] === 0) { this.open = true; this.ping = setInterval(() => { try { this.ws.send(new Uint8Array([0xC0, 0])); } catch (e) { } }, 15000); if (this.onopen) this.onopen(); }
          else this._closed();
        } else if (t === 3) { // PUBLISH
          const tl = (body[0] << 8) | body[1], topic = td.decode(body.subarray(2, 2 + tl));
          let p = 2 + tl; if ((h >> 1) & 3) p += 2;
          if (this.onmsg) try { this.onmsg(topic, td.decode(body.subarray(p)), !!(h & 1)); } catch (e) { console.error(e); }
        }
      }
    }
    sub(...topics) { if (!this.open) return; const id = this.pid++; const parts = [new Uint8Array([id >> 8, id & 255])]; for (const t of topics) parts.push(mqStr(t), new Uint8Array([0])); this.ws.send(mqPkt(0x82, parts)); }
    pub(topic, payload, retain) { if (!this.open) return false; try { this.ws.send(mqPkt(0x30 | (retain ? 1 : 0), [mqStr(topic), te.encode(payload)])); return true; } catch (e) { return false; } }
    end() { if (this.dead) return; try { this.ws.send(new Uint8Array([0xE0, 0])); } catch (e) { } this.dead = true; this.open = false; clearInterval(this.ping); setTimeout(() => { try { this.ws.close(); } catch (e) { } }, 100); }
  }
  class Emitter {
    constructor() { this._h = {}; this.open = false; }
    on(e, f) { (this._h[e] = this._h[e] || []).push(f); return this; }
    _emit(e, ...a) { for (const f of this._h[e] || []) try { f(...a); } catch (err) { console.error(err); } }
  }

  /* ═════ Värd ═════ */
  // Värden lyssnar hos ALLA förmedlare samtidigt och mobilerna sprids ut mellan dem. Öppna förmedlare begränsar
  // hur många anslutningar som får komma från samma IP-adress (alla mobiler på samma wifi), så med 12 spelare
  // på en enda förmedlare kunde de sista stängas ute. Nu hamnar bara några få på varje.
  class HostConn extends Emitter {
    constructor(owner, id, bi) { super(); this.owner = owner; this.rid = id; this.bi = bi; this.relay = true; this.open = true; }
    _pub(payload) { const m = this.owner.links.get(this.bi); return !!(m && m.open && m.pub(T(this.owner.pin, 'c/' + this.rid), payload)); }
    send(obj) { if (this.open) this._pub(JSON.stringify(obj)); }
    close() { if (!this.open) return; this._pub('\u0001close'); this._gone(); }
    _gone() { if (!this.open) return; this.open = false; if (this.owner.conns.get(this.rid) === this) this.owner.conns.delete(this.rid); this._emit('close'); }
  }
  class RelayHost {
    // opts: onConn(conn), onReady(brokerIndex), onFail(), onTaken(), onLinks(list)
    constructor(pin, opts) {
      this.pin = pin; this.opts = opts; this.conns = new Map(); this.links = new Map(); this.ready = false; this.dead = false; this.bi = 0;
      this.hid = 'h' + rid(); this.settled = 0; this.banned = new Set();
      for (let i = 0; i < BROKERS.length; i++) this._link(i, true, 0);
      // ingen förmedlare alls inom 9 s → misslyckat
      this.failT = setTimeout(() => { if (!this.ready && !this.dead) { this.failed = true; this.opts.onFail && this.opts.onFail(); } }, 9000);
    }
    get m() { return this.links.get(this.bi) || [...this.links.values()][0] || null; }
    readyList() { return [...this.links.keys()].sort((a, b) => a - b); }
    _settle() {
      // första förmedlaren klar: vänta en liten stund på de andra så att QR-koden kan peka ut alla
      if (this.ready || this.dead || !this.links.size) return;
      const go = () => { if (this.ready || this.dead || !this.links.size) return; clearTimeout(this.failT); this.ready = true; this.bi = this.readyList()[0]; this.opts.onReady && this.opts.onReady(this.bi); };
      if (this.settled >= BROKERS.length) go(); else if (!this.waitT) this.waitT = setTimeout(go, 1500);
    }
    _link(bi, first, fails) {
      if (this.dead || this.banned.has(bi)) return;
      const m = new Mqtt(BROKERS[bi], { topic: T(this.pin, 'info'), payload: '', retain: true });
      let up = false;
      const to = setTimeout(() => { if (!up) { m.onclose = null; m.end(); lost(); } }, 6000);
      const lost = () => {
        clearTimeout(to);
        if (this.links.get(bi) === m) this.links.delete(bi);
        if (first && !up) { this.settled++; this._settle(); }
        if (this.dead) return;
        this.opts.onLinks && this.opts.onLinks(this.readyList());
        // försök igen med längre och längre paus (3 s … 30 s)
        setTimeout(() => this._link(bi, false, fails + 1), Math.min(30000, 3000 * Math.pow(1.6, fails)) + Math.random() * 1000);
      };
      m.onclose = lost;
      m.onopen = () => {
        if (this.dead) { m.end(); return; }
        clearTimeout(to);
        let checked = false;
        m.onmsg = (topic, msg, retained) => {
          if (topic === T(this.pin, 'info')) {
            if (!checked && retained && msg && !msg.includes('"' + this.hid + '"')) {
              checked = true; m.onclose = null; m.end(); this.banned.add(bi);
              if (!this.ready) { this.taken = true; this.destroy(true); this.opts.onTaken && this.opts.onTaken(); }
            }
            return;
          }
          if (topic !== T(this.pin, 'h')) return;
          const bar = msg.indexOf('|'); if (bar < 1) return;
          const id = msg.slice(0, bar), body = msg.slice(bar + 1);
          let c = this.conns.get(id);
          // "leave" (mobilens testamente) räknas bara från den förmedlare mobilen faktiskt använder
          if (body === '\u0001leave') { if (c && c.bi === bi) c._gone(); return; }
          if (!c) { c = new HostConn(this, id, bi); this.conns.set(id, c); this.opts.onConn && this.opts.onConn(c); }
          c.bi = bi;
          if (body === '\u0001join') { m.pub(T(this.pin, 'c/' + id), '\u0001ok'); return; }
          let data; try { data = JSON.parse(body); } catch (e) { return; }
          c._emit('data', data);
        };
        m.sub(T(this.pin, 'info'), T(this.pin, 'h'));
        setTimeout(() => {
          if (this.dead || m.dead || checked) return;
          checked = true; up = true; fails = 0;
          m.pub(T(this.pin, 'info'), JSON.stringify({ app: 'quizchampions', host: this.hid, t: Date.now() }), true);
          this.links.set(bi, m);
          m.onclose = () => { up = false; lost(); };
          if (first) { this.settled++; this._settle(); }
          this.opts.onLinks && this.opts.onLinks(this.readyList());
        }, first ? 900 : 300);
      };
    }
    destroy(quiet) {
      if (this.dead) return; this.dead = true; clearTimeout(this.failT); clearTimeout(this.waitT);
      const links = [...this.links.values()]; this.links.clear();
      for (const m of links) {
        if (!m.open) continue;
        if (!quiet) for (const c of this.conns.values()) m.pub(T(this.pin, 'c/' + c.rid), '\u0001close');
        if (!this.taken) m.pub(T(this.pin, 'info'), '', true);
      }
      for (const c of [...this.conns.values()]) { c.open = false; }
      this.conns.clear();
      setTimeout(() => { for (const m of links) try { m.onclose = null; m.end(); } catch (e) { } }, 200);
    }
  }

  /* ═════ Mobil ═════ */
  // hint: förmedlarna värden har (från QR-koden, t.ex. "0.1.3"). Varje mobil börjar på "sin" förmedlare
  // (utifrån sitt slumpade id) så att mobilerna sprids ut; svarar inte värden där provas nästa.
  const hashOf = s => { let h = 7; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0; return h; };
  function brokerOrder(hint, id) {
    const all = BROKERS.map((_, i) => i);
    const pref = String(hint == null ? '' : hint).split(/[.,\s]+/).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < BROKERS.length);
    const uniq = [...new Set(pref.length ? pref : all)];
    const k = hashOf(id) % uniq.length, first = uniq.slice(k).concat(uniq.slice(0, k));
    return first.concat(all.filter(i => !first.includes(i)));
  }
  class RelayClient extends Emitter {
    constructor(pin, hint, avoid) {
      super(); this.pin = pin; this.rid = 'm' + rid(); this.relay = true; this.dead = false;
      let order = brokerOrder(hint, this.rid);
      // tappade vi kontakten via en förmedlare: lägg den sist så att nästa försök tar en annan
      if (avoid != null && order.length > 1) order = order.filter(i => i !== avoid).concat(order.includes(avoid) ? [avoid] : []);
      this.order = order; this._try(0);
    }
    _try(n) {
      if (this.dead) return;
      if (n >= this.order.length) { this._fail(this.netOk ? 'peer-unavailable' : 'network'); return; }
      const bi = this.order[n];
      const m = new Mqtt(BROKERS[bi], { topic: T(this.pin, 'h'), payload: this.rid + '|\u0001leave' });
      this.m = m;
      let seen = false, up = false;
      const next = () => { if (this.dead || this.m !== m) return; m.onclose = null; m.end(); this.m = null; this._try(n + 1); };
      const to = setTimeout(() => { if (!up) next(); }, 6000);
      m.onclose = () => { clearTimeout(to); if (this.open) this._lost(); else next(); };
      m.onopen = () => {
        if (this.dead) { m.end(); return; }
        clearTimeout(to); up = true; this.netOk = true;
        m.onmsg = (topic, msg) => {
          if (topic === T(this.pin, 'info')) {
            if (!msg) { if (this.open) this._lost(); return; }
            if (!seen) { seen = true; m.pub(T(this.pin, 'h'), this.rid + '|\u0001join'); }
            return;
          }
          if (msg === '\u0001ok') { if (!this.open) { this.open = true; this.broker = bi; this._emit('open'); } return; }
          if (msg === '\u0001close') { this._lost(); return; }
          if (!this.open) return;
          let data; try { data = JSON.parse(msg); } catch (e) { return; }
          this._emit('data', data);
        };
        m.sub(T(this.pin, 'info'), T(this.pin, 'c/' + this.rid));
        // inget rum med den PIN-koden hos den här förmedlaren (eller inget svar på join) → prova nästa
        setTimeout(() => { if (!seen) next(); }, 3000);
        setTimeout(() => { if (seen && !this.open) next(); }, 7000);
      };
    }
    _fail(type) { if (this.dead) return; this.dead = true; this._emit('error', { type }); }
    _lost() { if (this.dead) return; this.dead = true; this.open = false; try { this.m && this.m.end(); } catch (e) { } this._emit('close'); }
    send(obj) { if (this.open && this.m) this.m.pub(T(this.pin, 'h'), this.rid + '|' + JSON.stringify(obj)); }
    close() {
      if (this.dead) return; this.dead = true; this.open = false;
      const m = this.m; if (m && m.open) m.pub(T(this.pin, 'h'), this.rid + '|\u0001leave');
      setTimeout(() => { try { m && m.end(); } catch (e) { } }, 150);
    }
  }

  window.QCRelay = { RelayHost, RelayClient, brokers: () => BROKERS.slice() };
})();
