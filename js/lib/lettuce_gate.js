/* Gerbang validasi: hanya foto SELADA KERITING (Lactuca sativa var. crispa) yang boleh dianalisis.
   Foto tanaman lain (daun halus, hijau tua, rumput, bunga, objek non-tanaman) ditolak sebelum analisis citra dijalankan.
   Syarat lolos = SEMUA kriteria terpenuhi (lihat LIMITS). Semua nilai dihitung dari piksel; tidak ada nilai acak. */
(function () {
    'use strict';
    var LIMITS = {
        MIN_COVERAGE: 0.18,      // porsi piksel hijau-daun terhadap seluruh frame
        HUE_MIN: 62, HUE_MAX: 112,   // hue rata-rata daun (derajat): hijau kekuningan s/d hijau segar khas selada
        MIN_VALUE: 0.42,         // kecerahan rata-rata daun (selada keriting cenderung hijau muda/terang)
        MAX_HUE_SD: 22,          // sebaran hue; campuran banyak warna (bunga, benda lain) ditolak
        MIN_SAT: 0.28, MAX_SAT: 1.0,
        MIN_RUFFLE: 0.20,        // kepadatan tepi lipatan/keriting di dalam daun (daun halus nilainya rendah)
        MIN_EDGE_ROUGH: 1.6,     // kekasaran tepi: keliling topeng / sqrt(luas), tepi bergelombang nilainya tinggi
        MIN_SCORE: 0.70
    };

    function rgb2hsv(r, g, b) {
        var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn, h = 0;
        if (d) {
            if (mx === r) h = ((g - b) / d) % 6; else if (mx === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
            h *= 60; if (h < 0) h += 360;
        }
        return [h, mx ? d / mx : 0, mx / 255];
    }
    function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
    /* skor 1 di dalam [lo,hi], menurun linear ke 0 sejauh 'soft' di luar rentang */
    function band(v, lo, hi, soft) { return v >= lo && v <= hi ? 1 : clamp01(1 - (v < lo ? lo - v : v - hi) / soft); }

    var NORM = 200;   // semua gambar diseragamkan ke sisi terpanjang 200px agar ambang tekstur tidak bergantung resolusi
    /* source: canvas / gambar / bitmap apa pun yang bisa digambar ke canvas. */
    function analyze(source, sw, sh) {
        sw = sw || source.naturalWidth || source.width; sh = sh || source.naturalHeight || source.height;
        var k0 = NORM / Math.max(sw, sh, 1), w = Math.max(8, Math.round(sw * k0)), h = Math.max(8, Math.round(sh * k0));
        var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        var cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(source, 0, 0, w, h);
        var d = cx.getImageData(0, 0, w, h).data, n = w * h, mask = new Uint8Array(n), lum = new Float32Array(n);
        var cnt = 0, hs = 0, hs2 = 0, ss = 0, vs = 0, i, p;
        for (i = 0, p = 0; p < n; i += 4, p++) {
            var r = d[i], g = d[i + 1], b = d[i + 2];
            lum[p] = 0.299 * r + 0.587 * g + 0.114 * b;
            if (g > r * 1.04 && g > b * 1.12 && g > 45) {
                mask[p] = 1; cnt++;
                var hv = rgb2hsv(r, g, b);
                hs += hv[0]; hs2 += hv[0] * hv[0]; ss += hv[1]; vs += hv[2];
            }
        }
        var f = { coverage: cnt / n, hue: 0, hueSd: 0, sat: 0, value: 0, ruffle: 0, edgeRough: 0 };
        if (cnt < 50) return verdict(f, ['Hampir tidak ada piksel daun hijau pada gambar.']);
        f.hue = hs / cnt; f.hueSd = Math.sqrt(Math.max(0, hs2 / cnt - f.hue * f.hue)); f.sat = ss / cnt; f.value = vs / cnt;

        /* tekstur lipatan: kepadatan tepi Sobel di dalam topeng daun */
        var edge = 0, inner = 0, x, y, k;
        for (y = 1; y < h - 1; y++) for (x = 1; x < w - 1; x++) {
            k = y * w + x; if (!mask[k]) continue;
            var gx = -lum[k - w - 1] - 2 * lum[k - 1] - lum[k + w - 1] + lum[k - w + 1] + 2 * lum[k + 1] + lum[k + w + 1];
            var gy = -lum[k - w - 1] - 2 * lum[k - w] - lum[k - w + 1] + lum[k + w - 1] + 2 * lum[k + w] + lum[k + w + 1];
            inner++; if (Math.sqrt(gx * gx + gy * gy) > 60) edge++;
        }
        f.ruffle = inner ? edge / inner : 0;

        /* kekasaran tepi: banyaknya piksel batas topeng dibanding akar luas (lingkaran = 3,55) */
        var bd = 0;
        for (y = 1; y < h - 1; y++) for (x = 1; x < w - 1; x++) {
            k = y * w + x; if (mask[k] && (!mask[k - 1] || !mask[k + 1] || !mask[k - w] || !mask[k + w])) bd++;
        }
        f.edgeRough = bd / Math.sqrt(cnt);

        var why = [];
        if (f.coverage < LIMITS.MIN_COVERAGE) why.push('daun hijau terlalu sedikit pada gambar (' + (f.coverage * 100).toFixed(0) + '%)');
        if (f.hue < LIMITS.HUE_MIN || f.hue > LIMITS.HUE_MAX) why.push('warna hijau tidak khas selada (hue ' + f.hue.toFixed(0) + '°)');
        if (f.value < LIMITS.MIN_VALUE) why.push('hijau terlalu gelap untuk selada keriting');
        if (f.hueSd > LIMITS.MAX_HUE_SD) why.push('warna terlalu beragam (bukan satu tanaman selada)');
        if (f.sat < LIMITS.MIN_SAT || f.sat > LIMITS.MAX_SAT) why.push('saturasi warna daun tidak sesuai');
        if (f.ruffle < LIMITS.MIN_RUFFLE) why.push('permukaan daun halus, tidak ada lipatan/keriting');
        if (f.edgeRough < LIMITS.MIN_EDGE_ROUGH) why.push('tepi daun rata, tidak bergelombang khas selada keriting');
        return verdict(f, why);
    }

    function verdict(f, why) {
        var L = LIMITS;
        var parts = [
            clamp01(f.coverage / L.MIN_COVERAGE), band(f.hue, L.HUE_MIN, L.HUE_MAX, 25), clamp01(f.value / L.MIN_VALUE),
            1 - clamp01((f.hueSd - L.MAX_HUE_SD) / 15), band(f.sat, L.MIN_SAT, L.MAX_SAT, 0.2),
            clamp01(f.ruffle / L.MIN_RUFFLE), clamp01(f.edgeRough / L.MIN_EDGE_ROUGH)
        ];
        var score = parts.reduce(function (a, v) { return a + v; }, 0) / parts.length;
        return { pass: why.length === 0 && score >= L.MIN_SCORE, score: score, reasons: why, features: f };
    }
    window.SeladaLettuceGate = { analyze: analyze, LIMITS: LIMITS };
})();
