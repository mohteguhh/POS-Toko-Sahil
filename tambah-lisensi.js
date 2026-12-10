const https = require('https');
const readline = require('readline');
const fs = require('fs');
const path = require('path');

const DB_HOST = 'database-aplikasi-toko-sahil-default-rtdb.asia-southeast1.firebasedatabase.app';
const SECRET_FILE = path.join(__dirname, 'firebase-secret.txt');

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
});

function ask(question) {
  return new Promise(resolve => rl.question(question, answer => resolve(answer.trim())));
}

function patchLicense(kode, data, secret) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(data);
    const reqPath = `/licenses/${encodeURIComponent(kode)}.json?auth=${encodeURIComponent(secret)}`;

    const req = https.request({
      hostname: DB_HOST,
      path: reqPath,
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }
    }, res => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(JSON.parse(body));
        } else {
          reject(new Error(`HTTP ${res.statusCode}: ${body}`));
        }
      });
    });

    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

async function main() {
  console.log('=================================================================');
  console.log('       TAMBAH LISENSI TOKO BARU (AMAN - TANPA TIMPA DATA)');
  console.log('=================================================================\n');

  let secret = '';
  if (fs.existsSync(SECRET_FILE)) {
    secret = fs.readFileSync(SECRET_FILE, 'utf8').trim();
  }

  if (!secret) {
    console.log('[!] File firebase-secret.txt belum ada.');
    console.log('    Ambil Database Secret di Firebase Console:');
    console.log('    Project Settings -> Service accounts -> Database secrets -> Show\n');
    secret = await ask('>> Masukkan Database Secret Firebase: ');
    if (!secret) {
      console.log('\n[X] Database Secret wajib diisi!');
      rl.close();
      return;
    }
    fs.writeFileSync(SECRET_FILE, secret, 'utf8');
    console.log('[OK] Secret disimpan ke firebase-secret.txt (tidak perlu input lagi nanti).\n');
  }

  const rawKode = await ask('>> Kode Lisensi (tanpa spasi, contoh: TOKO-BERKAH): ');
  const kode = rawKode.replace(/\s+/g, '-').toUpperCase();
  if (!kode) {
    console.log('\n[X] Kode lisensi tidak boleh kosong!');
    rl.close();
    return;
  }

  const namaToko = (await ask(`>> Nama Toko (Enter = ${kode}): `)) || kode;
  const hargaInput = await ask('>> Harga per bulan (Enter = 100000): ');
  const harga = parseInt(hargaInput, 10) || 100000;
  const bulanInput = await ask('>> Masa aktif berapa bulan? (Enter = 1): ');
  const bulan = parseInt(bulanInput, 10) || 1;

  const now = new Date();
  const exp = new Date(now);
  exp.setMonth(exp.getMonth() + bulan);
  exp.setUTCHours(23, 59, 59, 0);

  const licenseData = {
    status: 'active',
    nama_toko: namaToko,
    harga_per_bulan: harga,
    created_at: now.toISOString(),
    expired_at: exp.toISOString()
  };

  console.log('\nMengirim lisensi ke Firebase...');
  try {
    await patchLicense(kode, licenseData, secret);
    console.log('\n[SUKSES] Lisensi berhasil ditambahkan tanpa menimpa data lain!');
    console.log('-----------------------------------------------------------------');
    console.log(`Kode Lisensi : ${kode}`);
    console.log(`Nama Toko    : ${namaToko}`);
    console.log(`Status       : active`);
    console.log(`Berlaku s/d  : ${exp.toISOString().split('T')[0]}`);
    console.log('-----------------------------------------------------------------');
  } catch (err) {
    console.error('\n[GAGAL] Tidak bisa menyimpan ke Firebase:', err.message);
    if (err.message.includes('401')) {
      console.error('Tips: Database Secret salah. Hapus file firebase-secret.txt lalu coba lagi.');
    }
  }

  rl.close();
}

main();
