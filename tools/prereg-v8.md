# Pre-registration — V8 Part B: comparables-population research (token-radar-01)

Ditulis 2026-12-07, SEBELUM komputasi apa pun di fase ini dijalankan.
File ini mengunci populasi, kandidat, tes, dan aturan adopsi. Tidak ada
ambang, definisi populasi, atau kandidat yang boleh berubah setelah hasil
dilihat. Skrip audit: `tools/v8-partb.mjs` (baru; `tools/v2-audit.mjs` dan
`tools/v2b-share.mjs` TIDAK diubah — keduanya adalah catatan V2).
Output: `~/workspace/proyek/token-radar-01/v8-partb.json`.
Build output ke `/tmp/v8-partb/` (tidak pernah ke repo).
Input: `~/workspace/makefun-kit-123/input` (snapshot.json, 758 protokol,
as_of 2026-11-14). Node 22 (nvm).

## Model saat ini (yang dipertahankan bila aturan adopsi tidak terpenuhi)

- Value-if: OLS ln(mcap) = a + b·ln(TVL/100M) pada 128 tokened protocols:
  a = 16.5851, b = 0.5223 (SE 0.0949), R² = 0.1939.
- LOO median multiplicative miss ×3.3987 (ditampilkan ×3.40);
  walk-forward ×3.0091 (ditampilkan ×3.01).
- Range cetak = 50% tengah residu LOO [q25 −1.184, q75 1.434] → ×0.306–×4.197;
  WF coverage 56.3% (n=48).
- Share: logistik S3 pada 442 protokol (244 tokened):
  beta [−0.8325 intercept, +0.6834 years, +0.2191 lnTVL, −1.5265 growth],
  medY 1.59. CV Brier 0.2093, WF Brier 0.2236 (base 0.2493 / 0.3523).
- Board = 178 baris. Verdict rule TIDAK berubah (lihat F5).

## (i) Populasi comparables — DITETAPKAN DI SINI

Comparables adalah tokened protocols dengan market cap valid yang lolos
product screen YANG SAMA dengan yang dilewati kandidat board — kedua sisi
model diperlakukan sama:

- Tabel token: satu baris per token berbeda yang diperdagangkan
  (`gecko_id` atau `symbol` non-null), mcap valid (`mcap_usd > 0`),
  mcap = median antar barisnya; baris wakil = baris TVL terbesar
  (konvensi yang sama dengan `tokTable` di `dashboard/model.js`).
- Lalu terapkan product screen pada baris wakil itu, persis seperti
  `prodExcl` / `tools/v2b-share.mjs`: kategori dalam {Bridge, Canonical
  Bridge, Liquid Staking, Liquid Restaking, Restaked BTC, CEX}; kata utuh
  wrapped/staked/staking dalam nama; nama diawali nama exchange
  (Binance, Coinbase, Bybit, Kraken, Bitget, OKX, Bitfinex, Gemini);
  penanda versi di akhir nama (`V\d+`, `v\d+`, `\d+\.\d+`).
- Token yang baris wakilnya gagal screen KELUAR dari comparables.
  Dilaporkan: n sesudah screen, jumlah keluar per alasan
  (category / word / exchange / version), dan n per kategori tipis.
- Alasan: V2 memakai 128 token tanpa screen, sementara kandidat board
  disaring — comparables yang tidak sebanding (produk wrapped/staked/
  bridge, versi, produk exchange) ikut menentukan kurva. Populasi baru
  ini adalah satu-satunya perubahan populasi; tidak ada filter lain
  (tidak ada batas TVL, umur, atau chain tambahan).

## (ii) Kandidat model nilai (value-if)

Rantai berurutan M1 → M6, sama seperti `tools/v2-audit.mjs`, tetapi
dipasang pada populasi (i):

- M1: flat multiple — median global rasio mcap/TVL (winsorized [0.001, 5]).
- M2: size curve — OLS ln(mcap) pada ln(TVL/100M), tanpa pooling.
- M3: M2 + efek kategori shrunk (partial pooling residu,
  w = n_cat/(n_cat+5), seperti V2).
- M4: M3 + 7-day growth (OLS pada clamp(chg,−50,100)/100; null → 0).
- M5: M4 + years listed (OLS pada min(ageDays,1095)/1095; null → median train).
- M6: M5 + chain count (OLS pada ln(chainCount)).
- MP (placebo, diuji terpisah sesudah M2): M2 + suku placebo — kolom
  growth yang DIPERMUTASI antar baris token dengan mulberry32(seed
  20261207), satu permutasi tetap yang dibuat sebelum split apa pun dan
  dibawa bersama barisnya di LOO maupun walk-forward (kolom placebo
  tidak membawa informasi apa pun tentang token itu). Placebo TIDAK
  PERNAH diadopsi. Bila placebo "membaik" (kedua metrik di kedua tes,
  lihat (iii)), itu adalah PERINGATAN: tes tidak dapat membedakan sinyal
  growth dari derau — maka suku growth (M4) DITOLAK juga walaupun
  nominalnya lolos, dan rantai berhenti di M3.

## (iii) Tes model nilai + aturan keep

- Leave-one-out (LOO): pasang pada n−1 token lain, prediksi token yang
  ditinggalkan. Walk-forward (WF): token dengan `listed_at` diketahui,
  diurutkan umur menurun (terdaftar lebih dulu = train); train = paruh
  lebih awal, test = paruh lebih akhir; pasang sekali pada train.
  (Split yang sama dengan V2-A; n berubah karena populasi (i).)
- Metrik, keduanya dihitung pada prediksi held-out di KEDUA tes:
  (a) RMSE log10 cap = akar rata-rata (log10(pred) − log10(actual))²;
  (b) median multiplicative miss = median max(pred/actual, actual/pred).
- Aturan keep: satu suku dipertahankan HANYA bila modelnya menurunkan
  KEDUA metrik di KEDUA tes dibanding model terakhir yang dipertahankan
  (4 perbandingan, semuanya harus membaik). Rantai berhenti pada DROP
  pertama. Pemenang = model terjauh yang dipertahankan.
- Dilaporkan juga (konteks, bukan kriteria adopsi): refit model saat ini
  (M2) pada populasi (i) — koefisien a, b, SE, R², LOO/WF miss + RMSE;
  kuantil residu LOO pemenang + coverage WF atas range 50% cetak, dengan
  tangga rekalibrasi yang sama seperti V2-A B3 (bila coverage WF 50%
  di luar [40%,60%], cetak interval 80% [q10,q90] dan nyatakan 80%;
  bila itu di luar [70%,90%], cetak [q05,q95] dan nyatakan 90%).

## (iv) Model token-share — disiplin yang sama

- Populasi TIDAK berubah (sudah memakai screen yang sama sejak V2-B1):
  758 protokol minus screen = 442 baris (244 tokened); held-out dan
  watchlist tetap masuk; kohort 2025-05-20 diperlakukan sebagai umur
  tidak diketahui (median train).
- Kandidat S0–S5 persis seperti `tools/v2b-share.mjs` (S0 base rate;
  S1 + years; S2 + lnTVL; S3 + growth; S4 + efek kategori; S5 + chains),
  fitting logistik IRLS ridge 1.0, 25 iterasi, dari beta = 0.
- Tes: (a) 10-fold CV — baris diurutkan slug, diacak sekali dengan
  mulberry32(seed 20261202), fold blok berurutan; (b) walk-forward —
  baris `listed_at` non-null diurutkan listed_at menaik (slug tiebreak),
  train paruh awal, test paruh akhir. Metrik: Brier score (utama) dan
  AUC (Mann-Whitney pada prediksi held-out), keduanya di kedua tes;
  log-loss dilaporkan juga.
- Aturan keep: satu suku dipertahankan HANYA bila Brier-nya lebih rendah
  di KEDUA tes dibanding model terakhir yang dipertahankan, DAN
  koefisiennya mempertahankan tanda di ≥90 dari 100 refit bootstrap
  berseded (mulberry32 seeds 1000..1099; untuk S4: tanda offset kategori
  terbesar), DAN AUC-nya tidak turun di tes mana pun dibanding model
  terakhir yang dipertahankan. Rantai berhenti pada DROP pertama.
- A5 (residu produk): residu LOO produk (value-if × share) dihitung pada
  baris tokened POPULASI (i) saja (n = n screened; semuanya punya baris
  share), dengan kedua model di-refit per lipatan; kuantil [q25,q75] /
  [q10,q90] + coverage LOO dan WF dilaporkan; IQR bootstrap share untuk
  10 baris board TVL terbesar (100 refit, seeds 2000..2099), seperti V2-B1.

## (v) Aturan adopsi — DITETAPKAN DI SINI

- Adopsi model baru HANYA bila miss held-out pemenang rantai nilai LEBIH
  RENDAH dari model saat ini di KEDUA tes: LOO < ×3.3987 (ditampilkan
  ×3.40) DAN walk-forward < ×3.0091 (ditampilkan ×3.01).
- Bila tidak terpenuhi di salah satu tes: KEEP — model saat ini dipertahankan
  (kurva ukuran M2 + share S3), `board.json` tetap byte-identik
  (sha cd869bd5…), dan itu dinyatakan apa adanya.
- Value dan share diadopsi/ditahan sebagai SATU paket: bila value tidak
  lolos bar, share pun tetap S3 walaupun ada kandidat share yang nominalnya
  membaik. Bila value lolos bar, share yang dipakai adalah pemenang rantai
  S0–S5 di bawah aturan (iv) (bisa tetap S3).
- Bila diadopsi: perbarui komentar `model.js`, metodologi, judge note,
  evidence card, regenerasi `board.json`, dan laporkan top 30 sebelum vs
  sesudah + berapa baris bergerak >10 tempat. TIDAK ada tuning: tidak ada
  varian model tambahan di luar kandidat di atas, tidak ada perubahan
  ambang setelah hasil dilihat.
- Bila tidak diadopsi: tidak ada perubahan model; yang berubah hanya F5
  (di bawah) dan pembaruan angka yang mengikutinya.

## F5 — Default skenario verdict — DITETAPKAN DI SINI, SEBELUM HITUNG VERDICT

Verdict rule TIDAK berubah: FARM bila net per jam ≥ $10, MARGINAL bila
net > $0, else SKIP. Yang ditetapkan di sini adalah default skenario
yang dipakai verdict itu:

- Default deposit (ticket): **$2.000** (sebelumnya $500).
- Default drop share: **10%** (tidak berubah).
- Default T-bill: **4%** (tidak berubah).
- Default horizon: **8 minggu** (tidak berubah).
- Value of time: **$10/jam** (tidak berubah).
- Opsi ticket ditambah satu di atas maksimum saat ini: **$5.000**
  (opsi menjadi [$200, $500, $2.000, $5.000]; maksimum lama $2.000).

Prinsip: default deposit harus cukup besar sehingga biaya tetap plan
(midpoint fee-tier × jumlah tx; tier terburuk C ≈ $5,50/tx, plan ≈ 4–5 tx
berbiaya → paling banyak ~$20–$27, biasanya <$1) dan waktu hands-on
(~3 jam, $30 pada $10/jam) menjadi kecil di sebelah drop yang bisa
dihasilkan deposit itu — sehingga verdict mengukur protokolnya, bukan
ukuran tiketnya. $2.000 adalah deposit terbesar yang SUDAH ditawarkan,
jadi default pindah ke puncak grid yang ada, bukan menciptakan level baru;
opsi $5.000 memperpanjang grid satu langkah di atas maksimum lama supaya
juri dapat menguji deposit yang lebih besar tanpa menggeser default.
Drop 10% dan horizon 8 minggu dipertahankan (keduanya opsi tengah) supaya
perubahan ini satu dimensi saja (hanya ticket).

Hitungan verdict (FARM / MARGINAL / SKIP) di bawah default baru dihitung
SETELAH file ini disimpan, dan baris defaults di judge note diperbarui
ke angka terukur itu dengan default baru yang dinyatakan. Tidak ada
perubahan ambang setelah hitungan dilihat.

## Catatan integritas

- Tidak ada materi peserta lain yang dibuka, diambil, atau dilihat di fase ini.
- Tidak ada commit, bundle, submit, atau signing di fase ini.
- Frasa load-bearing yang harus ikut diperbarui bila model berubah:
  'b = 0.52', angka miss LOO/WF, 'marked †' + nama skrip audit, angka
  funnel, '178 protocols', as_of '2026-11-14', '128 tokened protocols'
  (detailTpl + chartTpl), dan hitungan verdict default (F5).
