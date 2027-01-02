// GUDANG: penyimpanan cadangan untuk daftar besar.
// localStorage dibatasi sekitar 5 juta huruf. Kalau mulai penuh, daftar besar dipindah ke IndexedDB,
// sedangkan kode lain tetap memakai localStorage.getItem/setItem seperti biasa.
(() => {
  if (window.Gudang) return;
  const P = Storage.prototype, ambil = P.getItem, taruh = P.setItem, buang = P.removeItem;
  const ls = (() => { try { return window.localStorage; } catch (e) { return null; } })();
  const TANDA = 'kasir_gudang_isi';
  const BESAR = ['kasir_products', 'kasir_customers', 'kasir_sales_deliveries', 'kasir_sales_returns', 'kasir_sales_list', 'kasir_expenses', 'kasir_stock_opnames', 'kasir_custom_vouchers', 'kasir_shifts', 'kasir_bundles', 'kasir_receipt_settings'];
  const MULAI = 2600000, SISAKAN = 1500000; // huruf: pindahkan saat setengah penuh, sampai tersisa segini
  const isi = new Map(), kotor = new Set(), hapus = new Set();
  let db = null, gagalBeruntun = 0;
  const ch = typeof BroadcastChannel === 'function' ? new BroadcastChannel('kasir-gudang') : null;
  const daftar = () => { try { const d = JSON.parse(ambil.call(ls, TANDA) || '[]'); return Array.isArray(d) ? d : []; } catch (e) { return []; } };
  const tandai = d => d.length ? taruh.call(ls, TANDA, JSON.stringify(d)) : buang.call(ls, TANDA);
  const penuh = e => e && (e.name === 'QuotaExceededError' || e.code === 22);

  function buka() {
    return db ? Promise.resolve(db) : new Promise((ok, no) => {
      if (typeof indexedDB === 'undefined') return no(new Error('IndexedDB tidak ada'));
      const q = indexedDB.open('kasir_gudang_db', 1);
      q.onupgradeneeded = () => q.result.createObjectStore('g');
      q.onsuccess = () => { db = q.result; db.onclose = () => { db = null; }; db.onversionchange = () => { db.close(); db = null; }; ok(db); };
      q.onerror = () => no(q.error); q.onblocked = () => no(new Error('terblokir'));
    });
  }
  const kerja = (mode, fn) => buka().then(d => new Promise((ok, no) => { const t = d.transaction('g', mode), h = fn(t.objectStore('g')); if (mode === 'readwrite' && t.commit) t.commit(); t.oncomplete = () => ok(h && h.result); t.onerror = t.onabort = () => no(t.error || new Error('batal')); }));

  // Tulis semua perubahan pada saat yang sama sekaligus. Tidak saling menunggu, supaya aman kalau halaman langsung dimuat ulang.
  // Salinan lama di localStorage baru dihapus setelah tulisan berhasil
  const berjalan = new Set();
  let terjadwal = false;
  function kirim() {
    terjadwal = false;
    if (!(kotor.size || hapus.size)) return;
    const k = [...kotor], h = [...hapus], nilai = k.map(x => isi.get(x));
    kotor.clear(); hapus.clear();
    const t = kerja('readwrite', s => { k.forEach((x, i) => { if (nilai[i] !== undefined) s.put(nilai[i], x); }); h.forEach(x => s.delete(x)); }).then(() => {
      gagalBeruntun = 0;
      k.forEach(x => { if (isi.has(x)) buang.call(ls, x); });
      if (ch && k.length) ch.postMessage({ k });
    }, e => {
      k.forEach(x => { if (isi.has(x)) kotor.add(x); }); h.forEach(x => { if (!isi.has(x)) hapus.add(x); }); gagalBeruntun++;
      console.error('❌ [Gudang] gagal menulis, dicoba lagi:', e && e.message);
      setTimeout(kirim, Math.min(30000, 1000 * gagalBeruntun));
    }).then(() => { berjalan.delete(t); });
    berjalan.add(t);
  }
  const jadwal = () => { if (!terjadwal) { terjadwal = true; queueMicrotask(kirim); } };
  async function tulis() { kirim(); while (berjalan.size) await Promise.all([...berjalan]); }
  const simpan = (k, v) => { isi.set(k, v); hapus.delete(k); kotor.add(k); jadwal(); };

  // Penuh mendadak: pindahkan daftar terbesar saat itu juga
  function daruratPindah(kecuali) {
    let t = null, n = 0;
    BESAR.forEach(k => { if (k === kecuali || isi.has(k)) return; const v = ambil.call(ls, k); if (v && v.length > n) { t = k; n = v.length; } });
    if (!t || n < 1000) return false;
    const v = ambil.call(ls, t);
    buang.call(ls, t); tandai([...new Set([...daftar(), t])]); simpan(t, v);
    return true;
  }

  P.getItem = function (k) { return this === ls && isi.has(String(k)) ? isi.get(String(k)) : ambil.call(this, k); };
  P.setItem = function (k, v) {
    if (this !== ls) return taruh.call(this, k, v);
    k = String(k); v = String(v);
    if (isi.has(k)) { if (isi.get(k) !== v) simpan(k, v); return; }
    if (BESAR.includes(k) && db && daftar().includes(k)) { simpan(k, v); return; } // sudah dipindah oleh tab lain
    try { return taruh.call(ls, k, v); } catch (e) {
      if (!penuh(e) || !db || !/^kasir_/.test(k)) throw e;
      if (BESAR.includes(k)) { buang.call(ls, k); tandai([...new Set([...daftar(), k])]); simpan(k, v); return; }
      while (daruratPindah(k)) { try { return taruh.call(ls, k, v); } catch (e2) { if (!penuh(e2)) throw e2; } }
      throw e;
    }
  };
  P.removeItem = function (k) {
    k = String(k);
    if (this === ls && (isi.has(k) || (BESAR.includes(k) && daftar().includes(k)))) { isi.delete(k); kotor.delete(k); hapus.add(k); tandai(daftar().filter(x => x !== k)); jadwal(); }
    return buang.call(this, k);
  };
  const bersih = P.clear;
  P.clear = function () { if (this === ls) { new Set([...isi.keys(), ...daftar()]).forEach(k => hapus.add(k)); isi.clear(); kotor.clear(); jadwal(); } return bersih.call(this); };

  // Pindahkan dengan tenang sebelum penuh: tulis, pastikan tersimpan, baru hapus dari localStorage
  async function rapikan() {
    if (!ls || window.__kasirTabLocked) return 0;
    let n = 0;
    try {
      await buka();
      const ukur = () => { let t = 0; for (let i = 0; i < ls.length; i++) { const k = ls.key(i); t += k.length + (ambil.call(ls, k) || '').length; } return t; };
      let total = ukur();
      if (total < MULAI) return 0;
      const urut = BESAR.filter(k => !isi.has(k)).map(k => [k, (ambil.call(ls, k) || '').length]).filter(x => x[1] > 20000).sort((a, b) => b[1] - a[1]);
      for (const [k] of urut) {
        if (total < SISAKAN) break;
        const v = ambil.call(ls, k); if (!v) continue;
        await kerja('readwrite', s => s.put(v, k));
        const cek = await kerja('readonly', s => s.get(k));
        if (cek !== v || isi.has(k)) continue;
        const kini = ambil.call(ls, k); if (kini === null) { await kerja('readwrite', s => s.delete(k)); continue; } // dihapus saat sedang dipindah
        tandai([...new Set([...daftar(), k])]); isi.set(k, kini);
        if (kini !== v) simpan(k, kini); else buang.call(ls, k);
        total -= v.length; n++;
        console.log(`📦 [Gudang] ${k} dipindah (${Math.round(v.length / 1024)} rb huruf)`);
        await new Promise(r => setTimeout(r, 50));
      }
    } catch (e) { console.warn('[Gudang] belum bisa merapikan:', e && e.message); }
    return n;
  }

  // Perubahan dari tab atau halaman lain (misalnya portal anggota)
  if (ch) ch.onmessage = async ev => {
    for (const k of (ev.data && ev.data.k) || []) {
      if (kotor.has(k)) continue;
      const v = await kerja('readonly', s => s.get(k)).catch(() => undefined);
      if (typeof v !== 'string' || kotor.has(k) || isi.get(k) === v) continue;
      isi.set(k, v);
      try { window.dispatchEvent(new StorageEvent('storage', { key: k, newValue: v, storageArea: ls })); } catch (e) {}
    }
  };

  async function muat() {
    for (let n = 0; ; n++) {
      try {
        const k = daftar(), v = await kerja('readonly', s => { const o = { result: {} }; k.forEach(x => { const q = s.get(x); q.onsuccess = () => { o.result[x] = q.result; }; }); return o; });
        const ada = [];
        k.forEach(x => { if (typeof v[x] === 'string') { isi.set(x, v[x]); ada.push(x); if (ambil.call(ls, x) !== null) buang.call(ls, x); } else if (ambil.call(ls, x) === null) ada.push(x); });
        const hilang = ada.filter(x => !isi.has(x));
        if (hilang.length) throw new Error('data belum terbaca: ' + hilang.join(', '));
        if (ada.length !== k.length) tandai(ada); // yang belum sempat pindah masih utuh di localStorage
        return;
      } catch (e) {
        console.error('[Gudang] gagal membaca:', e && e.message);
        if (n < 3) { db = null; await new Promise(r => setTimeout(r, 400 * (n + 1))); continue; }
        await tanyaGagal();
        if (!daftar().length) return;
      }
    }
  }
  // Jangan pernah membuka kasir dengan daftar kosong: nanti data asli tertimpa
  function tanyaGagal() {
    return new Promise(ok => {
      let cloud = false; try { cloud = (JSON.parse(ambil.call(ls, 'kasir_app_config') || '{}')).enableCloudSync === true; } catch (e) {}
      const d = document.createElement('div');
      d.id = 'gudang-gagal';
      d.style.cssText = 'position:fixed;inset:0;z-index:2147483600;background:#f1f5f9;display:flex;align-items:center;justify-content:center;padding:1rem;font-family:sans-serif;color:#0f172a';
      d.innerHTML = '<div style="background:#fff;border-radius:14px;max-width:440px;padding:1.5rem;box-shadow:0 20px 40px rgba(0,0,0,.15)"><h2 style="margin:0 0 .5rem;font-size:1.2rem">Data di komputer ini belum bisa dibaca</h2><p style="margin:0 0 1rem;line-height:1.5">Datanya tidak dihapus. Kasir belum dibuka supaya data tidak tertimpa. Tutup tab kasir lain, lalu coba lagi.</p><button id="gudang-ulang" style="padding:.7rem 1.1rem;border:0;border-radius:8px;background:#ea580c;color:#fff;font-weight:700;cursor:pointer">Coba Lagi</button>' + (cloud ? ' <button id="gudang-cloud" style="padding:.7rem 1.1rem;border:1px solid #cbd5e1;border-radius:8px;background:#fff;font-weight:700;cursor:pointer">Ambil Ulang dari Cloud</button>' : '') + '</div>';
      document.body.appendChild(d);
      d.querySelector('#gudang-ulang').onclick = () => { d.remove(); ok(); };
      if (cloud) d.querySelector('#gudang-cloud').onclick = () => { tandai([]); d.remove(); ok(); };
    });
  }

  const perluMuat = !!ls && daftar().length > 0;
  let selesai = !perluMuat;
  const siap = perluMuat ? new Promise(ok => { const m = () => muat().then(() => { selesai = true; ok(); }); document.body ? m() : document.addEventListener('DOMContentLoaded', m, { once: true }); }) : Promise.resolve();
  if (ls && !perluMuat) buka().catch(() => {});

  window.Gudang = {
    siap, rapikan, tulis,
    get selesai() { return selesai; },
    daftar: () => [...isi.keys()],
    // Semua data kasir, termasuk yang sudah dipindah
    semua() { const o = {}; for (let i = 0; i < ls.length; i++) { const k = ls.key(i); if (k && k.startsWith('kasir_') && k !== TANDA) o[k] = ambil.call(ls, k); } isi.forEach((v, k) => { o[k] = v; }); return o; },
    // Jalankan skrip utama. Kalau ada data di gudang, tunggu terbaca dulu lalu susul urutan "halaman siap"-nya
    jalankan(src) {
      if (selesai) { document.write('<script src="' + src + '"><\/script>'); return; }
      siap.then(() => {
        const antre = [], asli = document.addEventListener;
        document.addEventListener = function (t, f, o) { if (t === 'DOMContentLoaded') antre.push(f); else asli.call(document, t, f, o); };
        Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'loading' });
        const s = document.createElement('script');
        s.src = src;
        const lanjut = () => { delete document.addEventListener; delete document.readyState; antre.forEach(f => { try { f.call(document, new Event('DOMContentLoaded')); } catch (e) { setTimeout(() => { throw e; }, 0); } }); };
        s.onload = lanjut; s.onerror = () => { delete document.addEventListener; delete document.readyState; location.reload(); };
        document.body.appendChild(s);
      });
    }
  };
  setTimeout(() => siap.then(rapikan), 20000);
  setInterval(() => siap.then(rapikan), 300000);
})();
