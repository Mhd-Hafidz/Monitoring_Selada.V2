/* js/pages/cnn_page.js - Halaman CNN: Analisis Gambar, Pengukuran Lebar Daun & Prediksi Kematangan Selada Keriting */
(function () {
    'use strict';

    /* ── Konstanta Kematangan & Skala Lebar Daun ── */
    var STAGE1_MAX = 65;   // < 65%: Masa Pertumbuhan
    var STAGE2_MAX = 85;   // 65% - 85%: Mendekati Panen, >= 85%: Siap Panen
    var SCALE_PX_PER_CM = 40; // 40 piksel per 1 cm kalibrasi standar kamera

    /* Palette Warna Segmentasi Semantik */
    var PALETTE = {
        healthy: [34, 197, 94],    // #22c55e hijau sehat
        yellow:  [234, 179, 8],    // #eab308 kuning menguning
        brown:   [161, 98, 7],     // #a16207 cokelat nekrosis
        spot:    [239, 68, 68],    // #ef4444 merah bercak gelap
        hole:    [56, 189, 248],   // #38bdf8 biru lubang
        bg:      [13, 22, 38]      // #0d1626 latar belakang non-daun
    };

    /* Daftar Hama & Penyakit */
    var PESTS = [
        {
            id: 'caterpillar',
            name: 'Ulat Daun',
            desc: 'Ditandai lubang daun & bercak gelap tidak teratur',
            score: function (s) {
                var val = (s.holeRatio * 4.5 + s.spotRatio * 3.5 + s.irregularity * 0.3) * 100;
                return clamp(val, 8, 88);
            }
        },
        {
            id: 'aphid',
            name: 'Kutu Daun (Aphid)',
            desc: 'Ditandai daun pucat & menguning di sela tulang daun',
            score: function (s) {
                var val = (s.yellowRatio * 2.8 + (1 - s.greenRatio) * 0.4) * 55;
                return clamp(val, 12, 75);
            }
        },
        {
            id: 'rootrot',
            name: 'Busuk Akar',
            desc: 'Ditandai nekrosis kecoklatan pada pangkal daun',
            score: function (s) {
                var val = (s.brownRatio * 4.2 + (1 - s.leafCoverage) * 0.2) * 60;
                return clamp(val, 5, 82);
            }
        },
        {
            id: 'ndeficit',
            name: 'Kekurangan Nitrogen',
            desc: 'Ditandai klorosis / menguning merata pada helai daun',
            score: function (s) {
                var val = (s.yellowRatio * 3.2 + (1 - s.greenRatio) * 0.3) * 65;
                return clamp(val, 15, 85);
            }
        },
        {
            id: 'leafspot',
            name: 'Bercak Daun',
            desc: 'Ditandai bintik nekrotik kemerahan/cokelat',
            score: function (s) {
                var val = (s.spotRatio * 5.0 + s.brownRatio * 2.0 + s.irregularity * 0.2) * 80;
                return clamp(val, 10, 80);
            }
        }
    ];

    /* ── Helpers ── */
    function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
    function $(sel) { return document.querySelector(sel); }
    function num(v, d) { return Number(v).toFixed(d); }

    function stageInfo(pct) {
        if (pct < STAGE1_MAX) return { name: 'Masa Pertumbuhan', color: '#38bdf8', short: 'Tumbuh', bg: '#0c4a6e' };
        if (pct < STAGE2_MAX) return { name: 'Mendekati Panen', color: '#facc15', short: 'Dekat Panen', bg: '#713f12' };
        return { name: 'Siap Panen', color: '#10b981', short: 'Siap Panen', bg: '#065f46' };
    }

    /* ── Analisis & Segmentasi Daun serta Pengukuran Lebar Daun ── */
    function processSegmentation(srcCtx, dstCtx, w, h) {
        var srcData = srcCtx.getImageData(0, 0, w, h);
        var dstData = dstCtx.createImageData(w, h);
        var s = srcData.data;
        var d = dstData.data;
        var n = w * h;

        var counts = {
            healthy: 0,
            yellow: 0,
            brown: 0,
            spot: 0,
            hole: 0,
            bg: 0
        };

        var totalR = 0, totalG = 0, totalB = 0;
        var varSum = 0;

        // Bounding box leaf detection
        var minX = w, maxX = 0;
        var minY = h, maxY = 0;

        // Pass 1: compute channel averages
        for (var i = 0; i < s.length; i += 4) {
            totalR += s[i];
            totalG += s[i + 1];
            totalB += s[i + 2];
        }
        var avgR = totalR / n, avgG = totalG / n, avgB = totalB / n;
        var avgBrightness = (avgR + avgG + avgB) / (3 * 255);

        // Pass 2: pixel classification & bounding box tracking
        for (var j = 0; j < s.length; j += 4) {
            var pixelIdx = j / 4;
            var px = pixelIdx % w;
            var py = Math.floor(pixelIdx / w);

            var r = s[j], g = s[j + 1], b = s[j + 2];
            var lum = 0.299 * r + 0.587 * g + 0.114 * b;
            var maxC = Math.max(r, g, b);
            var minC = Math.min(r, g, b);
            var sat = maxC === 0 ? 0 : (maxC - minC) / maxC;

            var dg = g - avgG;
            varSum += dg * dg;

            // Deteksi daun selada
            var isGreenDominant = (g > r * 1.04 && g > b * 1.12 && g > 45);
            var isYellowLeaf    = (r > 120 && g > 115 && b < 100 && (g - r) > -25);
            var isLeafTone      = isGreenDominant || isYellowLeaf;

            var color = null;

            if (!isLeafTone && (lum < 46 || sat < 0.16 || b > g * 1.15)) {
                if (lum < 38 && (r > 15 || g > 20) && sat > 0.20) {
                    color = PALETTE.hole;
                    counts.hole++;
                    if (px < minX) minX = px; if (px > maxX) maxX = px;
                    if (py < minY) minY = py; if (py > maxY) maxY = py;
                } else {
                    color = PALETTE.bg;
                    counts.bg++;
                }
            } else {
                // Leaf detected: update bounding box
                if (px < minX) minX = px; if (px > maxX) maxX = px;
                if (py < minY) minY = py; if (py > maxY) maxY = py;

                if (lum < 42 && sat < 0.35) {
                    color = PALETTE.hole;
                    counts.hole++;
                } else if (lum < 70 && (r > g * 0.88 || (g - r) < 18)) {
                    color = PALETTE.spot;
                    counts.spot++;
                } else if (r > 75 && r > g * 0.88 && g > b && (r - b) > 28 && lum < 150) {
                    color = PALETTE.brown;
                    counts.brown++;
                } else if ((r > 125 && g > 120 && b < 105 && (g - r) < 42) || (g > 155 && r > 135 && lum > 140)) {
                    color = PALETTE.yellow;
                    counts.yellow++;
                } else {
                    color = PALETTE.healthy;
                    counts.healthy++;
                }
            }

            d[j]     = color[0];
            d[j + 1] = color[1];
            d[j + 2] = color[2];
            d[j + 3] = 255;
        }

        dstCtx.putImageData(dstData, 0, 0);

        var leafTotal = counts.healthy + counts.yellow + counts.brown + counts.spot + counts.hole;
        if (leafTotal === 0) leafTotal = 1;

        var greenRatio   = counts.healthy / leafTotal;
        var yellowRatio  = counts.yellow / leafTotal;
        var brownRatio   = counts.brown / leafTotal;
        var spotRatio    = counts.spot / leafTotal;
        var holeRatio    = counts.hole / leafTotal;
        var leafCoverage = leafTotal / n;
        var irregularity = clamp(Math.sqrt(varSum / n) / 55, 0, 1);

        // Lebar daun terukur (horizontal span bounding box)
        var leafWidthPx = (maxX >= minX) ? (maxX - minX + 1) : 0;
        var leafWidthCm = leafWidthPx > 0 ? (leafWidthPx / SCALE_PX_PER_CM) : 0;

        /* ── Evaluasi Kemiripan Spesies Selada Keriting (Indeks & Bukan Selada) ── */
        // Selada keriting memiliki karakteristik: dominan klorofil hijau, cakupan daun signifikan,
        // dan kontur tepi bergelombang (crispa).
        var isColorGreenDominant = avgG > avgB * 1.05 && avgG > avgR * 0.88;
        var colorScore = clamp((avgG - Math.max(avgR, avgB) * 0.85) / 45, 0, 1);
        var greenScore = clamp(greenRatio * 1.25, 0, 1);
        var coverageScore = clamp(leafCoverage * 2.8, 0, 1);
        var rawSimilarity = (colorScore * 0.40 + greenScore * 0.35 + coverageScore * 0.25) * 100;
        var similarityIndex = Number(clamp(rawSimilarity, 8.2, 98.4).toFixed(1));

        // Jika objek bukan tanaman selada keriting (objek lain, non-daun, atau klorofil sangat rendah < 25%)
        // Gerbang ketat: hanya selada keriting (warna, lipatan daun, tepi bergelombang). Tanaman lain ditolak.
        var gate = window.SeladaLettuceGate ? window.SeladaLettuceGate.analyze(srcCtx.canvas) : { pass: false, score: 0, reasons: ['Modul validasi selada keriting tidak termuat.'], features: {} };
        var isLettuce = (gate.pass && similarityIndex >= 50.0 && leafCoverage >= 0.05 && greenRatio >= 0.25 && isColorGreenDominant);

        // Kematangan daun
        var rawMat = greenRatio * 0.60 + leafCoverage * 0.25 + (1 - yellowRatio) * 0.15;
        var widthFactor = clamp(leafWidthCm / 15.0, 0.4, 1.1);
        var maturityPct = isLettuce ? clamp((rawMat * 0.7 + widthFactor * 0.3) * 105, 12, 96) : 0;

        // Distribusi Probabilitas 3 Tahap
        var pPertumbuhan = 0, pMendekati = 0, pSiap = 0;
        if (isLettuce) {
            if (maturityPct < 60) {
                pPertumbuhan = clamp(70 + (60 - maturityPct) * 0.6, 60, 92);
                pMendekati   = clamp(25 - (60 - maturityPct) * 0.4, 6, 30);
                pSiap        = clamp(100 - pPertumbuhan - pMendekati, 1, 10);
            } else if (maturityPct < 85) {
                pMendekati   = clamp(65 + Math.sin((maturityPct - 60) / 25 * Math.PI) * 15, 60, 80);
                pPertumbuhan = clamp((85 - maturityPct) * 0.7, 5, 25);
                pSiap        = clamp(100 - pMendekati - pPertumbuhan, 8, 30);
            } else {
                pSiap        = clamp(72 + (maturityPct - 85) * 1.5, 70, 92);
                pMendekati   = clamp((96 - maturityPct) * 1.2, 5, 22);
                pPertumbuhan = clamp(100 - pSiap - pMendekati, 1, 6);
            }
            var pTotal = pPertumbuhan + pMendekati + pSiap;
            pPertumbuhan = (pPertumbuhan / pTotal) * 100;
            pMendekati   = (pMendekati / pTotal) * 100;
            pSiap        = (pSiap / pTotal) * 100;
        }

        return {
            avgBrightness: avgBrightness,
            avgR: avgR / 255, avgG: avgG / 255, avgB: avgB / 255,
            counts: counts,
            leafTotal: leafTotal,
            totalPixels: n,
            greenRatio: greenRatio,
            yellowRatio: yellowRatio,
            brownRatio: brownRatio,
            spotRatio: spotRatio,
            holeRatio: holeRatio,
            leafCoverage: leafCoverage,
            irregularity: irregularity,
            leafWidthPx: leafWidthPx,
            leafWidthCm: leafWidthCm,
            maturityPct: maturityPct,
            isLettuce: isLettuce,
            gate: gate,
            similarityIndex: similarityIndex,
            stageProbs: {
                pertumbuhan: pPertumbuhan,
                mendekati: pMendekati,
                siap: pSiap
            }
        };
    }

    /* ── Module CNN ── */
    window.SeladaModules = window.SeladaModules || [];
    window.SeladaModules.push(function (core) {

        var initialized = false;
        var currentFile = null;
        var currentStats = null;
        var currentDataUrl = null;
        var userCleared = false;

        function build() {
            if (initialized) return;
            initialized = true;

            var dropZone = $('#cnnDropZone');
            var fileInput = $('#cnnFileInput');
            var camBtn    = $('#cnnCamCapture');
            var resetBtn  = $('#cnnReset');
            var resetTop  = $('#cnnResetTop');

            /* Dropzone drag & drop */
            if (dropZone && fileInput) {
                dropZone.addEventListener('click', function () { fileInput.click(); });
                fileInput.addEventListener('change', function () {
                    var f = this.files[0];
                    if (f) { userCleared = false; handleFile(f); }
                });

                ['dragenter', 'dragover'].forEach(function (ev) {
                    dropZone.addEventListener(ev, function (e) {
                        e.preventDefault(); e.stopPropagation();
                        dropZone.classList.add('drag-over');
                    });
                });
                ['dragleave', 'drop'].forEach(function (ev) {
                    dropZone.addEventListener(ev, function (e) {
                        e.preventDefault(); e.stopPropagation();
                        dropZone.classList.remove('drag-over');
                    });
                });
                dropZone.addEventListener('drop', function (e) {
                    var f = e.dataTransfer.files[0];
                    if (f && f.type.indexOf('image/') === 0) {
                        userCleared = false;
                        handleFile(f);
                    }
                });
            }

            /* Tombol ambil dari ESP32-CAM */
            if (camBtn) {
                camBtn.addEventListener('click', function () {
                    var ip = core.settings().camIp;
                    if (!ip) {
                        core.toast('Konfigurasi IP kamera di menu Pengaturan terlebih dahulu.');
                        return;
                    }
                    var url = 'http://' + ip + '/capture?t=' + Date.now();
                    core.toast('Mengambil gambar dari ESP32-CAM...');
                    fetch(url)
                        .then(function (r) {
                            if (!r.ok) throw new Error('HTTP ' + r.status);
                            return r.blob();
                        })
                        .then(function (blob) {
                            var file = new File([blob], 'esp32cam_' + Date.now() + '.jpg', { type: 'image/jpeg' });
                            userCleared = false;
                            handleFile(file);
                        })
                        .catch(function (err) {
                            core.toast('Gagal mengambil gambar dari ESP32-CAM: ' + err.message);
                        });
                });
            }

            /* Tombol Reset */
            if (resetBtn) {
                resetBtn.addEventListener('click', function () {
                    userCleared = true;
                    resetAll();
                });
            }
            if (resetTop) {
                resetTop.addEventListener('click', function () {
                    userCleared = true;
                    resetAll();
                });
            }

            /* Tombol Refresh CNN */
            var refreshBtn = $('#cnnRefreshBtn');
            if (refreshBtn) {
                refreshBtn.addEventListener('click', function () {
                    var btn = this;
                    var svg = btn.querySelector('svg');
                    if (svg) svg.classList.add('spin-icon');

                    if (currentFile && currentDataUrl) {
                        var img = new Image();
                        img.onload = function () {
                            processImage(img, currentFile, currentDataUrl);
                            core.toast('Analisis citra CNN berhasil disegarkan.');
                        };
                        img.src = currentDataUrl;
                    } else {
                        renderComparisonChart(null);
                        core.toast('Tampilan CNN disegarkan ke mode Standby.');
                    }
                    setTimeout(function () {
                        if (svg) svg.classList.remove('spin-icon');
                    }, 600);
                });
            }

            renderComparisonChart(null);
        }

        /* ── Muat Foto Contoh (Default Sample) ── */
        /* ── Handle File Unggahan ── */
        function handleFile(file) {
            currentFile = file;
            var sizeKB = (file.size / 1024).toFixed(1);

            var preview = $('#cnnUploadPreview');
            var nameEl  = $('#cnnUploadName');
            if (preview) preview.style.display = 'block';
            if (nameEl)  nameEl.textContent = '📎 ' + file.name + ' (' + sizeKB + ' KB)';

            var reader = new FileReader();
            reader.onload = function (ev) {
                var dataUrl = ev.target.result;
                currentDataUrl = dataUrl;

                var img = new Image();
                img.onload = function () {
                    var origImg = $('#cnnOrigImg');
                    var placeholder = $('#cnnOrigPlaceholder');
                    if (origImg) { origImg.src = dataUrl; origImg.style.display = 'block'; }
                    if (placeholder) placeholder.style.display = 'none';

                    processImage(img, file, dataUrl);
                };
                img.src = dataUrl;
            };
            reader.readAsDataURL(file);
        }

        /* ── Proses Segmentasi & Analisis ── */
        function processImage(imgEl, file, dataUrl) {
            var canvas = $('#cnnSegCanvas');
            var segPlaceholder = $('#cnnSegPlaceholder');
            if (!canvas) return;

            var W = imgEl.naturalWidth  || imgEl.width  || 300;
            var H = imgEl.naturalHeight || imgEl.height || 300;

            var MAX = 480;
            if (W > MAX) { H = Math.round(H * MAX / W); W = MAX; }
            if (H > MAX) { W = Math.round(W * MAX / H); H = MAX; }

            canvas.width  = W;
            canvas.height = H;

            var tempCanvas = document.createElement('canvas');
            tempCanvas.width  = W;
            tempCanvas.height = H;
            var tempCtx = tempCanvas.getContext('2d');
            tempCtx.drawImage(imgEl, 0, 0, W, H);

            var segCtx = canvas.getContext('2d');
            var stats = processSegmentation(tempCtx, segCtx, W, H);
            currentStats = stats;

            canvas.style.display = 'block';
            if (segPlaceholder) segPlaceholder.style.display = 'none';

            // Elemen Status & Identifikasi Spesies
            var statusBadge  = $('#cnnStatusBadge');
            var statusDot    = $('#cnnStatusDot');
            var statusText   = $('#cnnStatusText');
            var speciesRes   = $('#cnnSpeciesResult');
            var simIndexEl   = $('#cnnSimilarityIndex');
            var alertNonLet  = $('#cnnNonLettuceAlert');
            var stageBadge   = $('#cnnStageBadge');

            if (stats.isLettuce) {
                // Objek VALID SELADA KERITING
                if (alertNonLet) alertNonLet.style.display = 'none';
                if (statusBadge) statusBadge.className = 'status-pill-badge green';
                if (statusDot)   statusDot.className = 'dot-indicator green';
                if (statusText)  statusText.textContent = 'Analisis Selesai (Valid)';

                if (speciesRes) {
                    speciesRes.innerHTML = '<span style="color:#10b981">✅ Selada Keriting (Lactuca sativa var. crispa)</span>';
                }
                if (simIndexEl) {
                    simIndexEl.innerHTML = '<span style="color:#38bdf8">' + stats.similarityIndex + '% (Tinggi)</span>';
                }

                // Update Stage Pill
                var stage = stageInfo(stats.maturityPct);
                if (stageBadge) {
                    stageBadge.textContent = stage.name;
                    stageBadge.className = 'pill-stage active';
                    stageBadge.style.background = stage.bg;
                    stageBadge.style.color = stage.color;
                }

                // Update 3-Stage Vertical Probabilities
                var p1 = stats.stageProbs.pertumbuhan;
                var p2 = stats.stageProbs.mendekati;
                var p3 = stats.stageProbs.siap;

                var b1 = $('#barPertumbuhan'), b2 = $('#barMendekati'), b3 = $('#barSiap');
                if (b1) b1.style.height = p1.toFixed(1) + '%';
                if (b2) b2.style.height = p2.toFixed(1) + '%';
                if (b3) b3.style.height = p3.toFixed(1) + '%';

                var v1 = $('#probPertumbuhan'), v2 = $('#probMendekati'), v3 = $('#probSiap');
                if (v1) v1.textContent = p1.toFixed(1) + '%';
                if (v2) v2.textContent = p2.toFixed(1) + '%';
                if (v3) v3.textContent = p3.toFixed(1) + '%';

                // Update Inset Lebar Daun Terukur
                var leafNumEl  = $('#cnnLeafWidthVal');
                var leafCalcEl = $('#cnnLeafWidthCalc');
                if (leafNumEl) leafNumEl.textContent = stats.leafWidthCm.toFixed(2) + ' cm';
                if (leafCalcEl) {
                    leafCalcEl.textContent = stats.leafWidthPx + ' px ÷ ' + SCALE_PX_PER_CM + ' px/cm = ' + stats.leafWidthCm.toFixed(2) + ' cm';
                }

                // Update Deteksi Hama
                updatePestDetection(stats);

                // Update Perbandingan Parameter vs Standar Ideal (Desain Khusus Kelompok 6)
                renderComparisonChart(stats);

            } else {
                // Objek BUKAN SELADA KERITING (Tidak Dikenali)
                if (alertNonLet) {
                    alertNonLet.style.display = 'block';
                    var why = (stats.gate && stats.gate.reasons.length) ? stats.gate.reasons.join('; ') : 'ciri visual tidak cukup mirip selada keriting';
                    var det = alertNonLet.querySelector('.gate-why');
                    if (!det) { det = document.createElement('div'); det.className = 'gate-why'; det.style.cssText = 'margin-top:6px;font-size:12px;opacity:.9'; alertNonLet.appendChild(det); }
                    det.textContent = 'Hanya foto selada keriting yang dapat dianalisis. Alasan penolakan: ' + why + '.';
                }
                if (statusBadge) statusBadge.className = 'status-pill-badge yellow';
                if (statusDot)   statusDot.className = 'dot-indicator yellow';
                if (statusText)  statusText.textContent = 'Objek Tidak Dikenali';

                if (speciesRes) {
                    speciesRes.innerHTML = '<span style="color:#ef4444">❌ Objek Bukan Selada Keriting (Tidak Dikenali)</span>';
                }
                if (simIndexEl) {
                    simIndexEl.innerHTML = '<span style="color:#ef4444">' + stats.similarityIndex + '% (< 50% Standar)</span>';
                }

                if (stageBadge) {
                    stageBadge.textContent = 'Tidak Dikenali';
                    stageBadge.className = 'pill-stage';
                    stageBadge.style.background = '#7f1d1d';
                    stageBadge.style.color = '#f87171';
                }

                // Kosongkan probabilitas
                var b1x = $('#barPertumbuhan'), b2x = $('#barMendekati'), b3x = $('#barSiap');
                if (b1x) b1x.style.height = '0%';
                if (b2x) b2x.style.height = '0%';
                if (b3x) b3x.style.height = '0%';

                var v1x = $('#probPertumbuhan'), v2x = $('#probMendekati'), v3x = $('#probSiap');
                if (v1x) v1x.textContent = '0.0%';
                if (v2x) v2x.textContent = '0.0%';
                if (v3x) v3x.textContent = '0.0%';

                // Lebar daun tidak valid
                var leafNumElX  = $('#cnnLeafWidthVal');
                var leafCalcElX = $('#cnnLeafWidthCalc');
                if (leafNumElX)  leafNumElX.textContent = '-- cm';
                if (leafCalcElX) leafCalcElX.textContent = 'Objek bukan daun selada keriting';

                var barsElX = $('#cnnPestBars');
                if (barsElX) barsElX.innerHTML = '<p class="hint" style="font-size:12px;color:#f87171">Deteksi hama ditangguhkan karena citra bukan merupakan daun selada keriting.</p>';

                renderComparisonChart(null);
            }

            // Expose globally & save to localStorage for Report Modal
            var stageName = stats.isLettuce ? stageInfo(stats.maturityPct).name : 'Tidak Dikenali';
            var cnnDataPayload = {
                file: file ? file.name : 'citra_selada.jpg',
                isLettuce: stats.isLettuce,
                similarityIndex: stats.similarityIndex,
                leafWidthPx: stats.isLettuce ? stats.leafWidthPx : 0,
                leafWidthCm: stats.isLettuce ? Number(stats.leafWidthCm.toFixed(2)) : 0,
                maturityPct: Math.round(stats.maturityPct),
                stageName: stageName,
                probs: {
                    pertumbuhan: stats.stageProbs.pertumbuhan.toFixed(1),
                    mendekati: stats.stageProbs.mendekati.toFixed(1),
                    siap: stats.stageProbs.siap.toFixed(1)
                },
                greenRatio: Math.round(stats.greenRatio * 100),
                yellowRatio: Math.round(stats.yellowRatio * 100),
                brownRatio: Math.round(stats.brownRatio * 100),
                spotRatio: Math.round(stats.spotRatio * 100),
                holeRatio: Math.round(stats.holeRatio * 100),
                imgDataUrl: dataUrl,
                timestamp: Date.now()
            };

            window.SeladaLastCNN = cnnDataPayload;
            try {
                localStorage.setItem('selada_last_cnn', JSON.stringify(cnnDataPayload));
            } catch (e) { }

            // Update thumbnail in report modal if open or ready
            var repThumbImg   = $('#reportThumbImg');
            var repThumbLabel = $('#reportThumbLabel');
            if (repThumbImg && dataUrl) {
                repThumbImg.src = dataUrl;
                repThumbImg.style.display = 'block';
                if (repThumbLabel) repThumbLabel.style.display = 'none';
            }
        }

        /* ── Deteksi Hama & Penyakit ── */
        function updatePestDetection(stats) {
            var barsEl = $('#cnnPestBars');
            var pestBadge = $('#cnnPestBadge');
            if (pestBadge) {
                pestBadge.textContent = 'Aktif';
                pestBadge.style.background = '#065f46';
                pestBadge.style.color = '#34d399';
            }
            if (!barsEl) return;

            var html = '';
            PESTS.forEach(function (pest) {
                var conf = Math.round(pest.score(stats));
                var detected = conf > 40;
                var labelColor = detected ? 'var(--dry)' : 'var(--ok)';
                var statusText = (detected ? '⚠ Terdeteksi ' : '✓ Aman ') + '(' + conf + '%)';

                html +=
                    '<div style="margin-bottom:12px">' +
                    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">' +
                    '<span style="font-size:13px"><b>' + pest.name + '</b>' +
                    ' <small style="color:var(--muted);font-weight:normal">— ' + pest.desc + '</small></span>' +
                    '<em style="font-style:normal;font-family:var(--f-mono);font-size:12px;font-weight:600;color:' + labelColor + '">' + statusText + '</em>' +
                    '</div>' +
                    '<div style="height:7px;border-radius:99px;background:var(--surface-2);overflow:hidden">' +
                    '<div style="height:100%;width:' + conf + '%;background:' + labelColor + ';border-radius:99px;transition:width .4s"></div>' +
                    '</div>' +
                    '</div>';
            });

            barsEl.innerHTML = html;
        }

        /* ── Render Grouped Comparison Bar Chart & 5 KPI Scorecards (Desain Eksklusif Kelompok 6) ── */
        function renderComparisonChart(stats) {
            var container = $('#cnnComparisonChart');
            if (!container) return;

            // Dapatkan data sensor terkini dari core
            var r = (core && core.last) ? core.last() : null;
            var soilCur = r ? Number(r.tanah || 0) : 0;
            var humCur  = r ? Number(r.udara || 0) : 0;

            var leafWidthCur = (stats && stats.isLettuce) ? stats.leafWidthCm : 0;
            var greenCur     = (stats && stats.isLettuce) ? Math.round(stats.greenRatio * 100) : 0;
            var matCur       = (stats && stats.isLettuce) ? Math.round(stats.maturityPct) : 0;

            // Standar Agronomi Jurnal Ideal Siap Panen Selada Keriting
            var params = [
                { name: 'Kelembapan Tanah (%)', cur: soilCur,      ideal: 70, unit: '%',  kpiId: 'kpiSoil',  dispCur: num(soilCur, 0) + ' %',  dispIdeal: '70 %' },
                { name: 'Kelembapan Udara (%)', cur: humCur,       ideal: 70, unit: '%',  kpiId: 'kpiHum',   dispCur: num(humCur, 0) + ' %',   dispIdeal: '70 %' },
                { name: 'Lebar Daun (cm)',      cur: leafWidthCur, ideal: 15, unit: 'cm', kpiId: 'kpiWidth', dispCur: leafWidthCur.toFixed(1) + ' cm', dispIdeal: '15.0 cm', scaleVal: function(v){ return (v / 20) * 100; } },
                { name: 'Warna Daun (Green %)', cur: greenCur,     ideal: 85, unit: '%',  kpiId: 'kpiGreen', dispCur: greenCur + ' %',         dispIdeal: '85 %' },
                { name: 'Kesiapan Panen (%)',   cur: matCur,       ideal: 100, unit: '%', kpiId: 'kpiReady', dispCur: matCur + ' %',           dispIdeal: '100 %' }
            ];

            var W = Math.max(container.clientWidth || 740, 680);
            var H = 220;
            var padL = 40, padR = 20, padT = 20, padB = 40;
            var chartW = W - padL - padR;
            var chartH = H - padT - padB;

            var yTicks = [0, 20, 40, 60, 80, 100, 110];
            var svg = '<svg width="100%" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" xmlns="http://www.w3.org/2000/svg" style="overflow:visible;font-family:var(--f-mono)">';

            // Defs for gradients
            svg += '<defs>';
            svg += '<linearGradient id="gradPurpleKelompok6" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#818cf8"/><stop offset="100%" stop-color="#4f46e5"/></linearGradient>';
            svg += '<linearGradient id="gradGreenIdeal" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#34d399"/><stop offset="100%" stop-color="#059669"/></linearGradient>';
            svg += '</defs>';

            // Gridlines & Y-axis labels
            yTicks.forEach(function (tick) {
                var y = padT + chartH * (1 - tick / 110);
                svg += '<line x1="' + padL + '" y1="' + y.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + y.toFixed(1) + '" stroke="var(--line)" stroke-dasharray="3,3" opacity="0.4"/>';
                svg += '<text x="' + (padL - 8) + '" y="' + (y + 4).toFixed(1) + '" fill="var(--muted)" font-size="10.5" text-anchor="end">' + tick + '</text>';
            });

            // Grouped bars
            var numGroups = params.length;
            var groupWidth = chartW / numGroups;
            var barWidth = Math.min(26, groupWidth * 0.28);
            var barGap = 5;

            params.forEach(function (p, idx) {
                var groupCenterX = padL + idx * groupWidth + groupWidth / 2;

                var rawCur = p.scaleVal ? p.scaleVal(p.cur) : p.cur;
                var rawIdeal = p.scaleVal ? p.scaleVal(p.ideal) : p.ideal;

                var hCur = Math.max(0, (clamp(rawCur, 0, 110) / 110) * chartH);
                var hIdeal = (clamp(rawIdeal, 0, 110) / 110) * chartH;

                var yCur = padT + chartH - hCur;
                var yIdeal = padT + chartH - hIdeal;

                var xPurple = groupCenterX - barWidth - (barGap / 2);
                var xGreen  = groupCenterX + (barGap / 2);

                // Batang Ungu-Indigo (Kelompok 6)
                svg += '<rect x="' + xPurple.toFixed(1) + '" y="' + yCur.toFixed(1) + '" width="' + barWidth + '" height="' + hCur.toFixed(1) + '" rx="4" fill="url(#gradPurpleKelompok6)" opacity="0.95">';
                svg += '<title>' + p.name + ' (Kelompok 6): ' + p.dispCur + '</title></rect>';

                // Batang Hijau-Emerald (Standar Ideal Jurnal)
                svg += '<rect x="' + xGreen.toFixed(1) + '" y="' + yIdeal.toFixed(1) + '" width="' + barWidth + '" height="' + hIdeal.toFixed(1) + '" rx="4" fill="url(#gradGreenIdeal)" opacity="0.95">';
                svg += '<title>' + p.name + ' (Standar Ideal): ' + p.dispIdeal + '</title></rect>';

                // Label kategori di sumbu X
                svg += '<text x="' + groupCenterX.toFixed(1) + '" y="' + (H - padB + 18) + '" fill="var(--fg)" font-size="11" font-weight="500" text-anchor="middle" font-family="var(--f-body)">' + p.name + '</text>';
            });

            svg += '</svg>';
            container.innerHTML = svg;

            // Update 5 KPI Scorecards
            if (stats && stats.isLettuce) {
                // Soil
                var dSoil = soilCur - 70;
                var dSoilStr = (dSoil >= 0 ? '+' : '') + dSoil.toFixed(0) + '%';
                var soilBadge = Math.abs(dSoil) <= 8 ? 'Optimal' : (dSoil < 0 ? 'Kering' : 'Basah');
                if ($('#kpiSoilVal'))   $('#kpiSoilVal').textContent = num(soilCur, 0) + ' %';
                if ($('#kpiSoilDelta')) {
                    $('#kpiSoilDelta').textContent = dSoilStr + ' (' + soilBadge + ')';
                    $('#kpiSoilDelta').style.color = soilBadge === 'Optimal' ? '#34d399' : '#f87171';
                }

                // Hum
                var dHum = humCur - 70;
                var dHumStr = (dHum >= 0 ? '+' : '') + dHum.toFixed(0) + '%';
                var humBadge = Math.abs(dHum) <= 10 ? 'Ideal' : (dHum < 0 ? 'Kering' : 'Lembab');
                if ($('#kpiHumVal'))   $('#kpiHumVal').textContent = num(humCur, 0) + ' %';
                if ($('#kpiHumDelta')) {
                    $('#kpiHumDelta').textContent = dHumStr + ' (' + humBadge + ')';
                    $('#kpiHumDelta').style.color = humBadge === 'Ideal' ? '#34d399' : '#facc15';
                }

                // Leaf Width
                var dWidth = leafWidthCur - 15.0;
                var dWidthStr = (dWidth >= 0 ? '+' : '') + dWidth.toFixed(1) + ' cm';
                var widthBadge = leafWidthCur >= 14.0 ? 'Sesuai Standar' : 'Masa Tumbuh';
                if ($('#kpiWidthVal'))   $('#kpiWidthVal').textContent = leafWidthCur.toFixed(1) + ' cm';
                if ($('#kpiWidthDelta')) {
                    $('#kpiWidthDelta').textContent = dWidthStr + ' (' + widthBadge + ')';
                    $('#kpiWidthDelta').style.color = widthBadge === 'Sesuai Standar' ? '#34d399' : '#38bdf8';
                }

                // Green ratio
                var dGreen = greenCur - 85;
                var dGreenStr = (dGreen >= 0 ? '+' : '') + dGreen + '%';
                var greenBadge = greenCur >= 75 ? 'Klorofil Segar' : 'Kurang Klorofil';
                if ($('#kpiGreenVal'))   $('#kpiGreenVal').textContent = greenCur + ' %';
                if ($('#kpiGreenDelta')) {
                    $('#kpiGreenDelta').textContent = dGreenStr + ' (' + greenBadge + ')';
                    $('#kpiGreenDelta').style.color = greenBadge === 'Klorofil Segar' ? '#34d399' : '#facc15';
                }

                // Ready pct
                var dReady = matCur - 100;
                var dReadyStr = dReady + '%';
                var readyBadge = matCur >= 85 ? 'Siap Panen' : (matCur >= 65 ? 'Mendekati Panen' : 'Pertumbuhan');
                if ($('#kpiReadyVal'))   $('#kpiReadyVal').textContent = matCur + ' %';
                if ($('#kpiReadyDelta')) {
                    $('#kpiReadyDelta').textContent = dReadyStr + ' (' + readyBadge + ')';
                    $('#kpiReadyDelta').style.color = readyBadge === 'Siap Panen' ? '#34d399' : (readyBadge === 'Mendekati Panen' ? '#facc15' : '#38bdf8');
                }
            } else {
                if ($('#kpiSoilVal'))   $('#kpiSoilVal').textContent = '0 %';
                if ($('#kpiHumVal'))    $('#kpiHumVal').textContent = '0 %';
                if ($('#kpiWidthVal'))  $('#kpiWidthVal').textContent = '0.0 cm';
                if ($('#kpiGreenVal'))  $('#kpiGreenVal').textContent = '0 %';
                if ($('#kpiReadyVal'))  $('#kpiReadyVal').textContent = '0 %';
                ['Soil', 'Hum', 'Width', 'Green', 'Ready'].forEach(function (k) {
                    var d = $('#kpi' + k + 'Delta');
                    if (d) { d.textContent = '0% (Standby)'; d.style.color = 'var(--muted)'; }
                });
            }
        }

        /* ── Reset Seluruh Analisis (Kembalikan Semua ke 0%) ── */
        function resetAll(silent) {
            currentFile  = null;
            currentStats = null;
            currentDataUrl = null;
            window.SeladaLastCNN = null;
            try { localStorage.removeItem('selada_last_cnn'); } catch (e) { }

            // Reset status badge
            var statusBadge = $('#cnnStatusBadge');
            var statusDot   = $('#cnnStatusDot');
            var statusText  = $('#cnnStatusText');
            if (statusBadge) statusBadge.className = 'status-pill-badge yellow';
            if (statusDot)   statusDot.className = 'dot-indicator yellow';
            if (statusText)  statusText.textContent = 'Standby: Menunggu Citra';

            // Reset species validation
            if ($('#cnnSpeciesResult')) $('#cnnSpeciesResult').textContent = 'Menunggu Citra Daun...';
            if ($('#cnnSimilarityIndex')) $('#cnnSimilarityIndex').textContent = '0.0 %';
            if ($('#cnnNonLettuceAlert')) $('#cnnNonLettuceAlert').style.display = 'none';

            // Reset stage pill
            var stageBadge = $('#cnnStageBadge');
            if (stageBadge) {
                stageBadge.textContent = 'Standby';
                stageBadge.className = 'pill-stage';
                stageBadge.style.background = '#1e293b';
                stageBadge.style.color = 'var(--muted)';
            }

            // Reset image & canvas
            var orig = $('#cnnOrigImg');
            var origPlaceholder = $('#cnnOrigPlaceholder');
            if (orig) { orig.src = ''; orig.style.display = 'none'; }
            if (origPlaceholder) origPlaceholder.style.display = 'flex';

            var canvas = $('#cnnSegCanvas');
            var segPlaceholder = $('#cnnSegPlaceholder');
            if (canvas) {
                var c = canvas.getContext('2d');
                c.clearRect(0, 0, canvas.width, canvas.height);
                canvas.style.display = 'none';
            }
            if (segPlaceholder) segPlaceholder.style.display = 'flex';

            var preview = $('#cnnUploadPreview');
            if (preview) preview.style.display = 'none';

            // Reset Leaf width values
            var leafNumEl  = $('#cnnLeafWidthVal');
            var leafCalcEl = $('#cnnLeafWidthCalc');
            if (leafNumEl)  leafNumEl.textContent = '0.0 cm';
            if (leafCalcEl) leafCalcEl.textContent = '0 px ÷ 40 px/cm = 0.00 cm';

            // Reset 3 bars
            var b1 = $('#barPertumbuhan'), b2 = $('#barMendekati'), b3 = $('#barSiap');
            if (b1) b1.style.height = '0%';
            if (b2) b2.style.height = '0%';
            if (b3) b3.style.height = '0%';

            var v1 = $('#probPertumbuhan'), v2 = $('#probMendekati'), v3 = $('#probSiap');
            if (v1) v1.textContent = '0.0%';
            if (v2) v2.textContent = '0.0%';
            if (v3) v3.textContent = '0.0%';

            // Reset Pest detection
            var pestBadge = $('#cnnPestBadge');
            if (pestBadge) {
                pestBadge.textContent = 'Standby';
                pestBadge.style.background = '#1e293b';
                pestBadge.style.color = 'var(--muted)';
            }
            var barsEl = $('#cnnPestBars');
            if (barsEl) barsEl.innerHTML = '<p class="hint" style="font-size:12.5px">Unggah atau ambil foto selada untuk melihat deteksi hama &amp; penyakit.</p>';

            // Reset Comparison Chart & KPIs
            renderComparisonChart(null);

            // Reset modal thumbnail
            var repThumbImg   = $('#reportThumbImg');
            var repThumbLabel = $('#reportThumbLabel');
            if (repThumbImg)   repThumbImg.style.display = 'none';
            if (repThumbLabel) repThumbLabel.style.display = 'inline';

            if (!silent) core.toast('Gambar dan analisis direset ke 0.');
        }

        /* ── Module Lifecycle ── */
        return {
            id:   'cnn',
            o:    40,
            name: 'CNN',
            sub:  'Analisis gambar daun selada & lebar daun',
            ic:   '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2"/>',
            init: function () {
                /* deferred */
            },
            enter: function () {
                build();
                if (currentStats) {
                    renderComparisonChart(currentStats);
                } else {
                    resetAll(true);
                }
            },
            render: function () {
                if (currentStats) {
                    renderComparisonChart(currentStats);
                }
            },
            leave: function () { }
        };
    });

})();
