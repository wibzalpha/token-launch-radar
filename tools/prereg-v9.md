# Pre-registration — V9 Part B: value + share model research (token-radar-01)

Ditulis 2026-12-08 07:41 WIB / 00:41 UTC, SEBELUM komputasi audit apa pun
di fase ini dijalankan. File ini mengunci populasi, kandidat, tes, dan
aturan adopsi. Tidak ada ambang, definisi populasi, atau kandidat yang
boleh berubah setelah hasil dilihat. Skrip audit: `tools/v9-partb.mjs`
(BARU; `tools/v8-partb.mjs`, `tools/v2-audit.mjs`, dan
`tools/v2b-share.mjs` TIDAK diubah — ketiganya adalah catatan V8/V2).
Output: `~/workspace/proyek/token-radar-01/v9-partb.json`.
Build output ke `/tmp/v9-partb/` (tidak pernah ke repo).
Input: `~/workspace/makefun-kit-123/input` (snapshot.json, 758 protokol,
as_of 2026-11-14, floor $50.000.000, watchlist 40). Node 22 (nvm).

## Model saat ini (yang dipertahankan bila aturan adopsi tidak terpenuhi)

- Value-if: OLS ln(mcap) = a + b·ln(TVL/100M) pada 92 tokened protocols
  tersaring (M2): a = 16,3710 (SE 0,2389), b = 0,3940 (SE 0,1218),
  R² = 0,1041. Presisi penuh di bawah.
- LOO median multiplicative miss ×3,2701 (ditampilkan ×3,27);
  walk-forward ×2,1057 (ditampilkan ×2,11).
- Range cetak = 50% tengah residu LOO [q25 −1,154, q75 1,369] →
  ×0,315–×3,933; WF coverage 60,0% (n=35); 80% coverage 74,3%.
- Share: logistik S3 pada 442 protokol (244 tokened):
  beta [−0,8325 intercept, +0,6834 years, +0,2191 lnTVL, −1,5265 growth],
  medY 1,59. CV Brier 0,2093, WF Brier 0,2236.
- Board = 178 baris. Verdict rule TIDAK berubah (FARM bila net/jam
  ≥ $10, MARGINAL bila net > $0, else SKIP; default tiket $2.000,
  drop 10%, T-bill 4%, horizon 8 minggu, $10/jam → FARM 89 / MARGINAL 70
  / SKIP 19).

## (i) Populasi coverage — DIREKONSILIASI DI SINI (PART 0 V9)

Rekonsiliasi memakai HANYA jalur kode repo sendiri
(`dashboard/model.js`: `noToken`, `prodExcl`, `heldOut`, `tokTable`,
`buildBoard`; `tools/playbook-data.mjs`: TABLES). Skrip:
`~/workspace/v9-part0/reconcile.mjs` + `reconcile2.mjs` +
`verify-final.mjs` + `nearmiss.mjs` (Node v22.23.5). Setiap hitungan di
bawah ini dihitung ulang dari snapshot kit-123, bukan disalin dari
laporan lama.

| Hitungan | Angka | Sumber (fungsi/file) |
|---|---|---|
| Protokol snapshot | 758 | `snapshot.protocols.length` |
| Tokened (gecko_id atau symbol non-null) | 416 | `noToken` = false (`model.js`); `buildBoard` `counts.tokSet` |
| Tanpa token | 342 | `noToken` = true; 416 + 342 = 758 |
| Tokened, mcap valid (tabel tanpa screen) | 128 | `tokTable(protocols, asOf, null)` |
| Tokened, tanpa mcap usable | 288 | 416 − 128 |
| Tokened, lolos screen produk (comparables V8) | 92 | `tokTable(protocols, asOf, TABLES)` |
| Tanpa token, gagal screen kategori | 128 | `prodExcl` = 'category' |
| Tanpa token, gagal screen versi | 11 | `prodExcl` = 'version' |
| Tanpa token, gagal screen kata | 5 | `prodExcl` = 'word' |
| Tanpa token, gagal screen exchange | 0 | `prodExcl` = 'exchange' |
| Tanpa token, lolos screen | 198 | 342 − 144 |
| Lolos screen, di watchlist | 40 | `snapshot.watchlist.length`; `counts.watchlistOnBoard` 40 |
| Lolos screen, di bawah floor, bukan watchlist | 138 | `counts.outsideWatchlist` |
| Lolos screen, di atas floor, di luar watchlist (held out) | 20 | `heldOut(p, floor, watchlist, TABLES)`; `counts.heldOut` |
| Board sekarang | 178 | 40 + 138; `counts.board` |
| Penyebut coverage (tanpa token, di luar kategori) | **214** | 342 − 128 = 178 + 20 + 11 + 5 |

Cek silang (semua cocok): ledger F4 — 128 + 288 + 128 + 11 + 5 + 40
+ 138 + 20 = 758. Screen atas SEMUA 758 protokol: kategori 233
(= 105 tokened + 128 tanpa token), kata 7 (= 2 + 5), exchange 0,
versi 76 (= 65 + 11) — cocok dengan `v8-partb.json` sharePopulation.

### Penyebut 214 — definisi yang dikunci

Penyebut coverage = protokol tanpa token yang TIDAK gagal screen
kategori: 214 = 178 board + 20 held out + 11 versi + 5 kata. Yang
dikeluarkan sebagai kelas dari penyebut hanyalah 128 kategori
(Bridge, Canonical Bridge, Liquid Staking, Liquid Restaking, Restaked
BTC, CEX) — screen produk yang sudah berlaku sejak V2, bukan
keputusan baru fase ini. Penyebut ini TIDAK BOLEH didefinisikan ulang
setelah hasil dilihat.

### Satu-satunya exclusion — DUPLIKAT KELUARGA, BY NAME

Aturan duplikat yang dikunci (mekanis, diputuskan sebelum hasil):
dua baris adalah duplikat keluarga bila, sesudah penanda screen
repo sendiri dihapus dari nama dan slug — penanda versi
(`VERSION_RE` di `model.js`: `\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$`)
dan kata wrapped/staked/staking (`WORD_RE`) — nama dasar DAN slug
dasar keduanya sama persis. Di dalam populasi 214, uji ini menemukan
TEPAT SATU tabrakan:

- **aera-v2 — "Aera V2"** (Onchain Capital Allocator, TVL $40.478.203,
  listed 2024-03-19, chains Ethereum/Base/Polygon/Arbitrum) dan
  **aera-v3 — "Aera V3"** (Onchain Capital Allocator, TVL $164.751.329,
  listed 2025-07-03, chains Base/Morph/Ethereum/Arbitrum/Optimism).
  Keduanya tanpa token (gecko_id null, symbol null), keduanya gagal
  screen versi, keduanya bernama dasar "aera" / slug dasar "aera".
  Tidak ada baris "Aera" lain di seluruh snapshot (hanya 2 baris ini
  yang menyebut aera, tokened maupun tidak). Ini satu protokol yang
  sama (Aera) yang tercatat dua kali sebagai dua versi — hanya satu
  yang bisa diranking.
- **Exclusion yang dikunci: `aera-v2` (Aera V2).** Wakil keluarga yang
  dipertahankan: `aera-v3` (Aera V3) — konvensi wakil = TVL terbesar,
  sama seperti `tokTable` (baris wakil = baris TVL terbesar).
  Aera V3 di atas floor ($164,8M ≥ $50M) dan di luar watchlist, jadi
  di bawah aturan held-out yang berlaku ia tetap held out, bukan
  board — angka 213 adalah hitungan coverage (protokol berbeda yang
  tercakup), BUKAN janji 213 baris board. Apa yang dilakukan build
  terhadap baris versi/kata yang dihitung ulang adalah keputusan
  build, di bawah definisi yang dikunci di sini.
- **Ceiling: 213/214.** 214 − 1 = 213. Tidak bisa lebih tinggi: dari
  214 protokol di penyebut, paling banyak 213 protokol berbeda yang
  bisa tercakup, karena Aera tercatat dua kali.

### Bukti tidak ada duplikat kedua

- Tabrakan nama dasar / slug dasar di dalam 214: HANYA "aera"
  (aera-v2 ↔ aera-v3). Ke-15 baris versi/kata lainnya TIDAK punya
  pasangan dasar: bdex-v3, bucket-protocol-v2, bulbaswap-v3,
  metric-v1, potatoswap-v2, privacy-pools-v1, rocketswap-anubis-v2,
  royco-v2, rysk-v12, catfee-staking-vault, chiliz-governance-staking,
  starknet-btc-staking, wemix.fi-staking, zircuit-staking — masing-masing
  nama dasarnya tidak sama dengan baris lain mana pun di 214.
- Tabrakan nama persis (case-insensitive) di dalam 214: TIDAK ADA.
- Pasangan slug-prefix (satu slug = awal slug lain + '-'): TIDAK ADA.
- Jadi tepat satu exclusion berprinsip yang dibutuhkan. Klaim
  "213/214 adalah ceiling snapshot" BENAR di bawah definisi di atas.

### Near-miss yang DICATAT — bukan duplikat menurut aturan ini

Heuristik `sameProject` yang lebih luas (kata nama bersama, seperti
di `dashboard/app.js` / `tools/a3-peers.mjs`) menandai pasangan lain
di dalam 214. Semuanya adalah produk BERBEDA dari satu proyek — nama
berbeda yang tidak menjadi sama sesudah penanda versi/kata dihapus,
TVL sendiri-sendiri — jadi BUKAN duplikat menurut aturan yang dikunci
di atas, dan TIDAK dikeluarkan dari 213. Daftar lengkap (supaya
keputusan ini bisa diaudit):

- Avant avETH (board rank 84) / Avant avUSD (held out) — dua produk
  Avant. Felix CDP (rank 81) / Felix Vaults (rank 74). Figure Markets
  Exchange (held out) / Figure Markets Prime (held out). Exponent
  Risk Tranching (rank 144) / Exponent Strategy Vaults (rank 127) /
  Exponent Yield Exchange (rank 38). Theo Network thBill (rank 175) /
  Theo Network thUSD (held out). UltraYield Curator (rank 62) /
  UltraYield Vaults (rank 98). Loopscale Curation (rank 170) /
  Loopscale Lending (held out). Katana DEX (rank 63) / Katana
  Pre-Launch (rank 93). Bucket CDP (rank 58) / Bucket Protocol V2
  (screened-versi) — yang paling dekat: nama dasar "bucket cdp" ≠
  "bucket protocol", jadi bukan duplikat menurut aturan ini.
- Stellar AMM / Stellar DeFi Hub / Stellar DEX dan Plasma One /
  Plasma Saving Vaults — "Stellar" dan "Plasma" adalah nama chain,
  bukan proyek yang sama.
- Bila wibz menghendaki aturan yang lebih luas ("satu baris per
  keluarga proyek"), ceiling-nya LEBIH RENDAH dari 213 (sembilan
  keluarga multi-produk di atas saja sudah memangkas 10 baris lagi,
  ke ~203/214, tanpa Stellar/Plasma) dan prereg ini HARUS ditulis
  ulang SEBELUM pekerjaan build memakai definisi itu. Sampai ada
  keputusan itu, definisi mekanis di atas yang berlaku.

## (ii) Populasi model — DITETAPKAN DI SINI

- **Value (comparables):** sama seperti V8 — 92 tokened protocols
  dengan mcap valid yang lolos screen produk YANG SAMA dengan
  kandidat board (`tokTable` dengan TABLES; baris wakil = TVL
  terbesar; mcap = median antar baris token itu). Keluar per alasan:
  kategori 34, kata 1, exchange 0, versi 1 (dari 128). Dengan
  listed_at: 70; dengan change_7d: 92; >1 chain: 50. WF: testable 70,
  train 35, test 35. TIDAK ada filter lain (tidak ada batas TVL,
  umur, atau chain tambahan).
- **Share:** TIDAK berubah sejak V2 — 758 protokol minus screen =
  442 baris (244 tokened); held-out dan watchlist tetap masuk;
  kohort 2025-05-20 diperlakukan sebagai umur tidak diketahui
  (median train). Keluar per alasan (semua 758): kategori 233, kata 7,
  exchange 0, versi 76. listed null 59, kohort 11, chg null 2.
  WF: testable 383, train 191, test 192 (train listed 2021-10-21 s.d.
  2025-04-28; test listed 2025-05-05 s.d. 2026-11-12).

## (iii) Kandidat model nilai (value-if)

Rantai berurutan M1 → M6, definisi PERSIS seperti
`tools/v8-partb.mjs` (dan `tools/v2-audit.mjs`), dipasang pada
populasi (ii):

- M1: flat multiple — median global rasio mcap/TVL (winsorized
  [0,001, 5]).
- M2: size curve — OLS ln(mcap) pada ln(TVL/100M), tanpa pooling.
- M3: M2 + efek kategori shrunk (partial pooling residu,
  w = n_cat/(n_cat+5)).
- M4: M3 + 7-day growth (OLS pada clamp(chg,−50,100)/100; null → 0).
- M5: M4 + years listed (OLS pada min(ageDays,1095)/1095; null →
  median train).
- M6: M5 + chain count (OLS pada ln(chainCount)).
- M0 (bentuk lama: median kategori shrunk × growth × age factor):
  pembanding saja, BUKAN kandidat.
- MP (placebo, diuji terpisah sesudah M2): M2 + suku placebo — kolom
  growth yang DIPERMUTASI antar baris token dengan mulberry32(seed
  **20261208**), satu permutasi tetap yang dibuat sebelum split apa
  pun dan dibawa bersama barisnya di LOO, 2-fold, maupun
  walk-forward. Placebo TIDAK PERNAH diadopsi. Bila placebo
  "membaik" (kedua metrik di KETIGA tes, lihat (iv)), itu adalah
  PERINGATAN: tes tidak dapat membedakan sinyal growth dari derau —
  maka suku growth (M4) DITOLAK juga walaupun nominalnya lolos, dan
  rantai berhenti di M3.

## (iv) Tes model nilai + aturan keep

- Leave-one-out (LOO): pasang pada n−1 token lain, prediksi token
  yang ditinggalkan.
- **2-fold (BARU di V9):** token diurutkan slug (urutan `tokTable`),
  diacak sekali dengan mulberry32(seed **20261208**, Fisher-Yates),
  dibelah dua paruh berurutan (46 + 46, n=92 genap); pasang pada satu
  paruh, prediksi paruh lain, lalu sebaliknya; metrik dihitung atas
  SEMUA 92 prediksi held-out yang digabung (bukan rata-rata dua
  lipatan). Angka per lipatan (miss dan RMSE masing-masing paruh)
  dilaporkan juga — stabilitas dibaca dari angka per lipatan, bukan
  hanya dari gabungan.
- Walk-forward (WF): token dengan `listed_at` diketahui, diurutkan
  umur menurun (terdaftar lebih dulu = train); train = paruh lebih
  awal, test = paruh lebih akhir; pasang sekali pada train. Split
  yang sama dengan V8 (testable 70, train 35, test 35).
- Metrik, keduanya dihitung pada prediksi held-out di KETIGA tes:
  (a) RMSE log10 cap = akar rata-rata (log10(pred) − log10(actual))²;
  (b) median multiplicative miss = median max(pred/actual,
  actual/pred).
- Aturan keep: satu suku dipertahankan HANYA bila modelnya menurunkan
  KEDUA metrik di KETIGA tes dibanding model terakhir yang
  dipertahankan (6 perbandingan, semuanya harus membaik; seri TIDAK
  dihitung membaik). Rantai berhenti pada DROP pertama. Pemenang =
  model terjauh yang dipertahankan.
- Dilaporkan juga (konteks, bukan kriteria adopsi): refit M2 pada
  populasi (ii) — koefisien a, b, SE, R², LOO/2-fold/WF miss + RMSE;
  kuantil residu LOO pemenang + coverage WF atas range 50% cetak,
  dengan tangga rekalibrasi yang sama seperti V8 (bila coverage WF
  50% di luar [40%,60%], cetak interval 80% [q10,q90] dan nyatakan
  80%; bila itu di luar [70%,90%], cetak [q05,q95] dan nyatakan 90%).

## (v) Model token-share — disiplin yang sama

- Populasi TIDAK berubah (lihat (ii)): 442 baris.
- Kandidat S0–S5 persis seperti `tools/v8-partb.mjs` (S0 base rate;
  S1 + years; S2 + lnTVL; S3 + growth; S4 + efek kategori shrunk
  w = n/(n+5), clamp [−2,2]; S5 + chains), fitting logistik IRLS
  ridge 1,0, 25 iterasi, dari beta = 0.
- Tes: (a) **2-fold** dan (b) **5-fold** — baris diurutkan slug,
  diacak sekali dengan mulberry32(seed **20261202**, Fisher-Yates —
  seed dan shuffle YANG SAMA dengan CV 10-fold V8), lipatan blok
  berurutan dengan fold = i % K (K = 2 dan K = 5); metrik dihitung
  atas SEMUA prediksi held-out yang digabung, DAN dilaporkan per
  lipatan (Brier dan AUC tiap lipatan — stabilitas dibaca dari angka
  per lipatan, bukan hanya dari gabungan); (c) **walk-forward** —
  baris `listed_at` non-null diurutkan listed_at menaik (slug
  tiebreak), train paruh awal, test paruh akhir (sama seperti V8:
  383 testable, train 191, test 192). Metrik: Brier score (utama)
  dan AUC (Mann-Whitney pada prediksi held-out), keduanya di ketiga
  tes; log-loss dilaporkan juga.
- (d) **10-fold CV — cek kontinuitas, BUKAN kriteria adopsi:** lipatan
  yang sama (seed 20261202, fold = i % 10) harus mereproduksi angka
  V8 untuk S3 (Brier 0,2093, AUC 0,7231, lihat (vii)). Bila tidak
  mereproduksi, audit BERHENTI dan melaporkan selisihnya — itu
  berarti skrip atau populasi berubah tanpa dicatat.
- Aturan keep: satu suku dipertahankan HANYA bila Brier-nya lebih
  rendah di KETIGA tes adopsi (2-fold, 5-fold, WF) dibanding model
  terakhir yang dipertahankan, DAN koefisiennya mempertahankan tanda
  di ≥90 dari 100 refit bootstrap berseded (mulberry32 seeds
  1000..1099; untuk S4: tanda offset kategori terbesar), DAN AUC-nya
  tidak turun di tes adopsi mana pun dibanding model terakhir yang
  dipertahankan. Rantai berhenti pada DROP pertama.
- A5 (residu produk): residu LOO produk (value-if × share) dihitung
  pada baris tokened POPULASI (ii) saja (n = 92; semuanya punya baris
  share), dengan kedua model di-refit per lipatan; kuantil [q25,q75] /
  [q10,q90] + coverage LOO dan WF dilaporkan; IQR bootstrap share
  untuk 10 baris board TVL terbesar (100 refit, seeds 2000..2099),
  seperti V8.

## (vi) ATURAN ADOPSI — KERAS (aturan wibz), DITETAPKAN DI SINI

Value dan share diadopsi/ditahan sebagai SATU paket. Satu perubahan
masuk HANYA bila ia memperbaiki SEMUA split sekaligus — tidak ada
metrik yang dikorbankan untuk metrik lain:

- **Value:** pemenang rantai nilai harus mengalahkan model saat ini
  (M2) pada KEDUA metrik (miss DAN RMSE) di KETIGA tes (LOO, 2-fold,
  WF) — 6 perbandingan, semuanya harus membaik (ketat, bukan seri).
  Bar LOO dan WF adalah angka V8 di (vii); bar 2-fold adalah angka
  M2 pada split 2-fold yang sama, yang dihitung di audit ini dan
  dicatat sebagai baseline.
- **Share:** pemenang rantai share harus mengalahkan model saat ini
  (S3) pada KEDUA metrik (Brier DAN AUC) di KETIGA tes (2-fold,
  5-fold, WF) — 6 perbandingan, semuanya harus membaik (ketat, bukan
  seri). Bar WF adalah angka V8 di (vii); bar 2-fold dan 5-fold
  adalah angka S3 pada split yang sama, yang dihitung di audit ini
  dan dicatat sebagai baseline.
- Bila SATU SAJA dari 12 perbandingan itu tidak membaik: KEEP —
  model saat ini dipertahankan (kurva ukuran M2 + share S3),
  `board.json` tetap byte-identik (sha
  988dc42546ec830065ca1676793a656fcc437ba398935168c268d1aee2126a0f),
  dan itu dinyatakan apa adanya.
- Bila diadopsi: perbarui komentar `model.js`, metodologi, judge note,
  evidence card, regenerasi `board.json`, dan laporkan top 30 sebelum
  vs sesudah + berapa baris bergerak >10 tempat. TIDAK ada tuning:
  tidak ada varian model tambahan di luar kandidat di atas, tidak ada
  perubahan ambang setelah hasil dilihat.
- Placebo yang "membaik" (lihat (iii)) = PERINGATAN dan DITOLAK:
  growth (M4) ditolak walaupun nominalnya lolos.
- Bila tidak diadopsi: tidak ada perubahan model; yang berubah hanya
  yang sudah dikunci di tempat lain (bukan di file ini).

## (vii) Bar adopsi — angka model saat ini, presisi penuh

Dari `~/workspace/proyek/token-radar-01/v8-partb.json` (audit V8,
skrip `tools/v8-partb.mjs` sha 516d9f4f…). Literal 2 desimal di
halaman harus membawa presisi penuh ini di audit.

**Value — M2 (92 tokened tersaring):**

| Model | LOO miss | LOO RMSE log10 | WF miss | WF RMSE log10 |
|---|---|---|---|---|
| M0 (bentuk lama) | 4,93871149346025 | 0,9742831483851628 | 4,8649436760716185 | 1,1230093106354089 |
| M1 flat | 4,646950623279993 | 0,9552256430504539 | 4,519543071388527 | 1,10310820583686 |
| **M2 size curve (saat ini)** | **3,2701375692241736** | **0,85442961000653** | **2,1056662513349997** | **0,9266873773816879** |
| M3 + kategori | 3,437893055844299 | 0,8438084740406276 | 2,142689303500439 | 0,9267081176929974 |
| M4 + growth | 3,7792172962995854 | 0,8567188078259921 | 2,209170799611156 | 0,9369709933554483 |
| M5 + years | 3,7458820985641053 | 0,8717782830173902 | 20,99435033129463 | 1,7741734017030035 |
| M6 + chains | 3,5477862559747937 | 0,8765149961563502 | 25,7692111577932 | 1,8272231464847986 |
| MP placebo (seed 20261207) | 3,564769384813583 | 0,8526600260203533 | 2,5949183624131353 | 0,9505103812803538 |

Bar value: LOO miss < 3,2701375692241736 DAN LOO RMSE <
0,85442961000653 DAN WF miss < 2,1056662513349997 DAN WF RMSE <
0,9266873773816879 DAN 2-fold miss + RMSE < baseline M2 2-fold
(dihitung di audit ini). M2 refit: a = 16,3710 (SE 0,2389),
b = 0,3940 (SE 0,1218), R² = 0,1041. Kuantil residu LOO M2:
q05 −3,4941586574005727, q10 −2,5131226707738716,
q25 −1,1536384591971176, q75 1,3693847252452889,
q90 2,274350423885531, q95 2,6857022147332956. Coverage:
LOO 50% = 0,5, LOO 80% = 0,782608695652174, WF 50% = 0,6,
WF 80% = 0,7428571428571429, WF 90% = 0,8. Range cetak: 50%
[q25,q75].

**Share — S3 (442 baris), 10-fold CV + WF (V8):**

| Model | CV Brier | CV AUC | WF Brier | WF AUC |
|---|---|---|---|---|
| S0 base | 0,24927390184336373 | 0,4026846332174201 | 0,3523082506418864 | 0,5000 |
| S1 + years | 0,2159823703077969 | 0,7032828282828283 | 0,2337773170325027 | 0,5169565761481667 |
| S2 + lnTVL | 0,21228054250566344 | 0,715805596953138 | 0,22550717057525113 | 0,5921661869603304 |
| **S3 + growth (saat ini)** | **0,2093107487573286** | **0,7230915714522272** | **0,22363271956315747** | **0,6038042798147917** |
| S4 + kategori | 0,1992792320680993 | 0,7534566981288293 | 0,2273753882237836 | 0,5985483669127769 |
| S5 + chains | 0,2003227831836017 | 0,7506209637357178 | 0,22666112437136873 | 0,5847828807408334 |

Bar share: 2-fold Brier + AUC dan 5-fold Brier + AUC < baseline S3
pada split yang sama (dihitung di audit ini) DAN WF Brier <
0,22363271956315747 DAN WF AUC > 0,6038042798147917. S3 beta (presisi
penuh): [−0,832462588286411, +0,6834480964411539,
+0,21913230783138402, −1,5264714633572003], SE [0,201334985830467,
0,10097756123332517, 0,06999642901182747, 0,6840192455806925],
medYears 1,587953456536619. A5 produk: [q25,q75] = [−0,8626763191555643,
1,7375820262477075] → ×0,422–×5,684; coverage LOO 50,0%, WF 45,0%
(n=20 tokened test rows).

## (viii) Angka yang sudah tercetak di halaman (untuk dibandingkan audit)

Angka-angka ini SUDAH tercetak di halaman/board V8 (`main.ts`:
`RECORDED_LADDER`, `SHARE_LADDER`, `SHARE_QUAL`; kartu F1; judge
note). Audit V9 harus bisa dibandingkan dengan angka ini satu per
satu; bila audit menghasilkan angka yang berbeda untuk model yang
sama di populasi yang sama, selisihnya dilaporkan, bukan disembunyikan.

- Kartu F1: miss ×3,27 LOO · ×2,11 WF (live); range stated 50% ·
  actual 60% WF (live); share Brier 0,209 CV · 0,224 WF · AUC 0,723 CV
  · 0,604 WF († recorded); terms M2 size curve · S3 share; FARM 89 of
  178; watchlist 40/40.
- Value ladder (recorded M0/M3–M6/MP + live M1–M2): M0 [4,9387,
  4,8649], M1 [4,6470, 4,5195], M2 [3,2701, 2,1057], M3 [3,4379,
  2,1427], M4 [3,7792, 2,2092], M5 [3,7459, 20,9944], M6 [3,5478,
  25,7692], MP [3,5648, 2,5949] (LOO, WF).
- Share ladder (recorded S0–S5): lihat tabel di (vii). Winner S3.
- Range: stated 50% [q25,q75] → ×0,315–×3,933; WF coverage 60,0%
  (n=35); 80% stated/actual 80%/74,3%.
- Funnel/ledger: 758 protokol; tokened valid cap 128; tokened no cap
  288; removed kategori 128 / versi 11 / kata 5; ranked watchlist 40;
  ranked below floor 138; held out 20. Exclusions tokened (F3): 172
  gagal screen (105 kategori, 2 kata, 0 exchange, 65 versi).
- Board: 178 baris; top 1 steakhouse-financial $34.885.318; terakhir
  monolith-market $321.196; seal 9f4b60e4; board.json
  988dc42546ec830065ca1676793a656fcc437ba398935168c268d1aee2126a0f;
  data.js a65af5dd…; teks dossier 64.533 B; dossier.json 573.829 B.
- Skenario default: tiket $2.000, drop 10%, T-bill 4%, horizon 8
  minggu, $10/jam → FARM 89 / MARGINAL 70 / SKIP 19.

## (ix) Bukti yang harus dicetak jujur — DITETAPKAN DI SINI

Angka yang dicetak di halaman HARUS sama dengan angka audit.
Tiga bukti ini diproduksi audit V9 (bukan hanya dihitung live di
browser tanpa jejak audit), dan apa pun yang dicetak dari ketiganya
harus sama persis dengan angka audit:

- **Kalibrasi (predicted vs observed per bin):** dari prediksi
  held-out 5-fold model share pemenang (split yang sama dengan (v));
  10 bin berisi jumlah sama, diurutkan predicted share; tiap bin
  melaporkan n, rata-rata predicted, dan observed rate (share baris
  yang benar-benar record token). Chart kalibrasi F11 di halaman
  harus memakai binning dan angka yang sama dengan tabel ini; bila
  chart live menghitung ulang dari full-fit in-sample, selisihnya
  dengan tabel held-out ini dilaporkan di audit dan chart diberi
  tanda recorded/live yang benar.
- **Rolling-origin:** 3 origin atas baris bertanggal (listed_at
  menaik, slug tiebreak): (a) train 50% paling awal → test 25%
  berikutnya; (b) train 60% paling awal → test 20% berikutnya;
  (c) train 70% paling awal → test 15% berikutnya. Untuk model
  pemenang nilai DAN share, laporkan metrik per origin (value: miss
  + RMSE; share: Brier + AUC). Bukti saja, BUKAN kriteria adopsi —
  tidak ada ambang yang dipasang di sini, dan tidak boleh ada ambang
  yang ditambahkan setelah hasil dilihat.
- **Conformal / coverage band:** untuk pemenang nilai, coverage band
  [q25,q75] dari residu LOO dihitung atas (a) residu LOO sendiri,
  (b) residu test WF, (c) residu held-out 2-fold — ketiganya
  dilaporkan. Angka "actual" coverage yang dicetak di halaman HARUS
  sama dengan angka (b) WF dari audit ini (split WF yang sama dengan
  V8). Tangga rekalibrasi V8 tetap berlaku (lihat (iv)).

## Catatan integritas

- Tidak ada materi peserta lain yang dibuka, diambil, atau dilihat
  di fase ini.
- Tidak ada commit, bundle, submit, atau signing di fase ini.
- Audit (`tools/v9-partb.mjs`) BARU boleh dijalankan SETELAH file ini
  disimpan; sha256 file ini dicatat di ledger V9 SEBELUM komputasi
  audit apa pun. Bila ada ambang, definisi populasi, seed, atau
  kandidat yang berubah sesudah itu, perubahan itu TIDAK SAH dan
  audit harus diulang dari prereg baru.
- Frasa load-bearing yang harus ikut diperbarui bila model berubah:
  'b = 0,39', angka miss LOO/WF/2-fold, 'marked †' + nama skrip
  audit, angka funnel, '178 protocols', as_of '2026-11-14',
  '92 tokened protocols' (detailTpl + chartTpl), hitungan verdict
  default, dan angka coverage 213/214 bila definisi (i) berubah.
