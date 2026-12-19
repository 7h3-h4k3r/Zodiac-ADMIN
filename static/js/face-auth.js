/* Face authentication (login + first-time enrollment) – face-api.js + jQuery */
(function ($) {
  'use strict';

  var MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.13/model/';
  var video = document.getElementById('cam');
  var state = { mode: 'login', hasFace: false, modelsReady: false, camReady: false, scanning: false, busy: false, fails: 0, timer: null, stream: null };

  /* ---------- helpers ---------- */
  function toast(msg, type) {
    var icon = { success: 'check-circle-fill', danger: 'x-circle-fill', warning: 'exclamation-triangle-fill', info: 'info-circle-fill' }[type || 'info'];
    var $t = $('<div class="app-toast t-' + (type || 'info') + '"><i class="bi bi-' + icon + '"></i><span></span></div>');
    $t.find('span').text(msg);
    $('#toastStack').append($t);
    setTimeout(function () { $t.addClass('show'); }, 10);
    setTimeout(function () { $t.removeClass('show'); setTimeout(function () { $t.remove(); }, 300); }, 3800);
  }

  function setStatus(kind, text, icon) {
    var icons = { idle: 'hourglass-split', ready: 'camera-video', scan: 'radar', ok: 'check-circle-fill', bad: 'x-circle-fill', warn: 'exclamation-triangle-fill' };
    $('#statusPill').attr('class', 'status-pill s-' + kind)
      .html('<i class="bi bi-' + (icon || icons[kind]) + '"></i> <span></span>').find('span').text(text);
    $('#scanFrame').toggleClass('scanning', kind === 'scan').toggleClass('matched', kind === 'ok').toggleClass('failed', kind === 'bad');
  }

  function busyBtn($btn, on) {
    $btn.prop('disabled', on).find('.btn-label').toggleClass('d-none', on).end().find('.spinner-border').toggleClass('d-none', !on);
  }

  function api(url, body) {
    return $.ajax({ url: url, method: 'POST', contentType: 'application/json', data: JSON.stringify(body || {}) });
  }

  function errMsg(xhr, fallback) {
    return (xhr.responseJSON && xhr.responseJSON.error) || fallback || 'Something went wrong';
  }

  /* ---------- theme ---------- */
  $('#themeBtn').on('click', function () {
    var next = $('html').attr('data-bs-theme') === 'dark' ? 'light' : 'dark';
    $('html').attr('data-bs-theme', next);
    try { localStorage.setItem('theme', next); } catch (e) {}
  });

  /* ---------- camera + models ---------- */
  function loadModels() {
    if (typeof faceapi === 'undefined') {
      setStatus('warn', 'Face library failed to load — use password');
      return $.Deferred().reject().promise();
    }
    // Fall back to the CPU backend when WebGL is unavailable (GPU acceleration off, VM, remote desktop…)
    var gl = document.createElement('canvas');
    var hasGL = !!(gl.getContext('webgl2') || gl.getContext('webgl'));
    var backendReady = Promise.resolve();
    if (!hasGL && faceapi.tf) {
      backendReady = faceapi.tf.setBackend('cpu').then(function () { return faceapi.tf.ready(); });
    }
    return $.when(backendReady.then(function () {
      return Promise.all([
        faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
        faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
        faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL)
      ]);
    })).then(function () { state.modelsReady = true; });
  }

  function startCamera() {
    var d = $.Deferred();
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('warn', 'Camera needs HTTPS or localhost');
      return d.reject().promise();
    }
    navigator.mediaDevices.getUserMedia({ video: { width: 480, height: 480, facingMode: 'user' }, audio: false })
      .then(function (stream) {
        state.stream = stream;
        video.srcObject = stream;
        video.onloadedmetadata = function () { $('#camPlaceholder').hide(); state.camReady = true; d.resolve(); };
      })
      .catch(function (e) {
        setStatus('bad', e && e.name === 'NotAllowedError' ? 'Camera permission denied' : 'No camera found');
        d.reject();
      });
    return d.promise();
  }

  function stopCamera() {
    clearTimeout(state.timer);
    state.scanning = false;
    if (state.stream) { state.stream.getTracks().forEach(function (t) { t.stop(); }); }
  }

  var detectorOpts = function () { return new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.55 }); };

  function detect() {
    return faceapi.detectSingleFace(video, detectorOpts()).withFaceLandmarks().withFaceDescriptor();
  }

  /* ---------- login scan loop ---------- */
  function startScanning() {
    if (state.scanning || !state.camReady || !state.modelsReady) return;
    state.scanning = true;
    state.fails = 0;
    $('#retryBtn').addClass('d-none');
    setStatus('scan', 'Scanning…');
    tick();
  }

  function tick() {
    if (!state.scanning) return;
    detect().then(function (res) {
      if (!res) { state.timer = setTimeout(tick, 500); return; }
      if (state.busy) return;
      state.busy = true;
      var descriptor = Array.prototype.slice.call(res.descriptor);
      api('/api/auth/login-face', { descriptor: descriptor }).done(function () {
        state.scanning = false;
        setStatus('ok', 'Face Matched — Entering Dashboard');
        stopCamera();
        setTimeout(function () { window.location.href = '/'; }, 700);
      }).fail(function (xhr) {
        state.busy = false;
        if (xhr.status === 401) {
          state.fails++;
          setStatus('bad', 'No Match — Retry');
          if (state.fails >= 5) {
            state.scanning = false;
            $('#retryBtn').removeClass('d-none');
            toast('Face not recognised. Retry or use the fallback password.', 'warning');
          } else {
            state.timer = setTimeout(function () { setStatus('scan', 'Scanning…'); tick(); }, 1200);
          }
        } else {
          state.scanning = false;
          setStatus('warn', errMsg(xhr, 'Login failed'));
          toast(errMsg(xhr, 'Login failed'), 'danger');
          $('#retryBtn').removeClass('d-none');
        }
      });
    }).catch(function () { state.timer = setTimeout(tick, 800); });
  }

  $('#retryBtn').on('click', startScanning);

  /* ---------- fallback password ---------- */
  function showFallback(on) {
    $('#passForm').toggleClass('d-none', !on);
    $('#faceActions').toggleClass('d-none', on || state.mode !== 'login');
    if (on) { state.scanning = false; clearTimeout(state.timer); setTimeout(function () { $('#loginPass').trigger('focus'); }, 50); }
    else if (state.mode === 'login') { startScanning(); }
  }
  $('#toggleFallback').on('click', function () { showFallback(true); });
  $('#backToFace').on('click', function () { showFallback(false); });

  $('#passForm').on('submit', function (e) {
    e.preventDefault();
    var $btn = $('#passBtn');
    busyBtn($btn, true);
    api('/api/auth/login-password', { password: $('#loginPass').val() }).done(function () {
      toast('Signed in', 'success');
      stopCamera();
      window.location.href = '/';
    }).fail(function (xhr) {
      toast(errMsg(xhr, 'Incorrect password'), 'danger');
      busyBtn($btn, false);
      $('#loginPass').val('').trigger('focus');
    });
  });

  /* ---------- enrollment ---------- */
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

  async function captureSamples(n) {
    var samples = [], attempts = 0;
    while (samples.length < n && attempts < 40) {
      attempts++;
      var res = await detect();
      if (res) {
        samples.push(Array.prototype.slice.call(res.descriptor));
        setStatus('scan', 'Captured ' + samples.length + ' / ' + n, 'camera');
        await sleep(450);
      } else {
        setStatus('warn', 'No face found — center your face');
        await sleep(350);
      }
    }
    if (samples.length < n) throw new Error('Could not capture a clear face. Check lighting and retry.');
    var avg = new Array(128).fill(0);
    samples.forEach(function (s) { for (var i = 0; i < 128; i++) avg[i] += s[i] / samples.length; });
    return avg;
  }

  $('#setupForm').on('submit', async function (e) {
    e.preventDefault();
    var pass = $('#setupPass').val();
    if (pass.length < 4) { toast('Backup password must be at least 4 characters', 'warning'); return; }
    var $btn = $('#enrollBtn');
    busyBtn($btn, true);
    try {
      var descriptor = await captureSamples(3);
      await api('/api/auth/register-face', { descriptor: descriptor, password: pass, display_name: $('#setupName').val() });
      setStatus('ok', 'Face enrolled — Entering Dashboard');
      toast('Face enrolled. Welcome!', 'success');
      stopCamera();
      setTimeout(function () { window.location.href = '/'; }, 800);
    } catch (err) {
      var msg = err && err.responseJSON ? err.responseJSON.error : (err && err.message) || 'Enrollment failed';
      setStatus('bad', 'Enrollment failed');
      toast(msg, 'danger');
      busyBtn($btn, false);
    }
  });

  /* ---------- boot ---------- */
  function setMode(mode) {
    state.mode = mode;
    if (mode === 'setup') {
      $('#panelTitle').text('Set up your store admin');
      $('#panelSub').text('Enroll your face once, plus a backup password.');
      $('#setupForm').removeClass('d-none');
      $('#faceActions').addClass('d-none');
    } else {
      $('#faceActions').removeClass('d-none');
      if (!state.hasFace) { showFallback(true); }
    }
  }

  $.getJSON('/api/auth/status').done(function (s) {
    if (s.logged_in) { window.location.href = '/'; return; }
    state.hasFace = s.has_face;
    setMode(s.has_admin ? 'login' : 'setup');

    // Camera first (so it turns on even if the face models are slow/blocked), then models.
    setStatus('idle', 'Starting camera…');
    startCamera().then(function () {
      setStatus('idle', 'Loading face models…');
      return loadModels().then(null, function () {
        if (typeof faceapi !== 'undefined') setStatus('warn', 'Face models failed to load — check internet');
        return $.Deferred().reject().promise();
      });
    }).then(function () {
      setStatus('ready', 'Camera Ready');
      $('#enrollBtn').prop('disabled', false);
      if (state.mode === 'login' && state.hasFace) { setTimeout(startScanning, 600); }
    }, function () {
      if (state.mode === 'login') showFallback(true);
    });
  }).fail(function () {
    setStatus('bad', 'Server unreachable');
    toast('Cannot reach the server', 'danger');
  });

  $(window).on('beforeunload', stopCamera);
})(jQuery);
