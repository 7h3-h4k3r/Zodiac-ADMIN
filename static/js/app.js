/* ShopDeck Admin – main application (jQuery + Bootstrap 5) */
(function ($) {
  'use strict';

  /* ======================================================================
   * Constants & state
   * ==================================================================== */
  var PRESET = window.PRESET_BADGES || {};
  var MAX_IMG = 5, MAX_VID_S = 20, MAX_IMG_MB = 5, MAX_VID_MB = 30;
  var VIEWS = ['dashboard', 'products', 'folders', 'form', 'lowstock', 'media', 'settings'];
  var FACE_CDN = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.13/dist/face-api.js';
  var FACE_MODELS = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.13/model/';

  var S = {
    view: null, folders: [], uncategorised: 0, products: [], sel: {}, reqId: 0,
    layout: store('layout') || 'table',
    f: { q: '', folder: '', mode: '', badge: '', status: '', sort: 'newest' },
    badgeLabels: {}, mediaType: '', mediaItems: [], previewId: null
  };
  var F = null; // product form state

  /* ======================================================================
   * Utilities
   * ==================================================================== */
  function store(k, v) {
    try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; }
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
  }
  function money(n) { return '₹' + (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 }); }
  function weight(g) { g = Number(g) || 0; return g >= 1000 ? (+(g / 1000).toFixed(2)) + ' kg' : (+g.toFixed(1)) + ' g'; }
  function num(sel) { var v = parseFloat($(sel).val()); return isFinite(v) ? v : 0; }
  function slugify(t) { return String(t || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); }
  function debounce(fn, ms) { var t; return function () { var a = arguments, c = this; clearTimeout(t); t = setTimeout(function () { fn.apply(c, a); }, ms); }; }
  function errText(xhr, fb) {
    if (xhr && xhr.responseJSON && xhr.responseJSON.error) return xhr.responseJSON.error;
    if (xhr && xhr.status === 0) return 'Network error — is the server running?';
    return fb || 'Something went wrong';
  }
  function fail(xhr, fb) { if (xhr && xhr.status === 401) return; toast(errText(xhr, fb), 'danger'); }
  function busy($btn, on) {
    $btn.prop('disabled', on).find('.btn-label').toggleClass('d-none', on).end().find('.spinner-border').toggleClass('d-none', !on);
  }

  function toast(msg, type) {
    type = type || 'info';
    var icon = { success: 'check-circle-fill', danger: 'x-circle-fill', warning: 'exclamation-triangle-fill', info: 'info-circle-fill' }[type];
    var $t = $('<div class="app-toast t-' + type + '" role="status"><i class="bi bi-' + icon + '"></i><span></span></div>');
    $t.find('span').text(msg);
    var $stack = $('#toastStack').append($t);
    while ($stack.children().length > 5) { $stack.children().first().remove(); }
    setTimeout(function () { $t.addClass('show'); }, 10);
    setTimeout(function () { $t.removeClass('show'); setTimeout(function () { $t.remove(); }, 320); }, 3600);
  }

  function api(method, url, data) {
    var cfg = { url: url, method: method, dataType: 'json' };
    if (data instanceof FormData) { cfg.data = data; cfg.processData = false; cfg.contentType = false; }
    else if (data !== undefined && method !== 'GET') { cfg.data = JSON.stringify(data); cfg.contentType = 'application/json'; }
    else if (data) { cfg.data = data; }
    return $.ajax(cfg);
  }

  $(document).on('ajaxStart', function () { $('#topLoader').removeClass('done').addClass('on'); })
    .on('ajaxStop', function () {
      $('#topLoader').removeClass('on').addClass('done');
      setTimeout(function () { $('#topLoader').removeClass('done'); }, 700);
    })
    .on('ajaxError', function (e, xhr) {
      if (xhr.status === 401) { window.location.href = '/login'; }
    });

  function confirmDialog(o) {
    var d = $.Deferred(), el = document.getElementById('confirmModal'), done = false;
    $('#confirmTitle').text(o.title || 'Are you sure?');
    $('#confirmBody').text(o.body || '');
    $('#confirmOk').text(o.ok || 'Delete').attr('class', 'btn ' + (o.danger === false ? 'btn-primary' : 'btn-danger'));
    $('#confirmIcon').toggleClass('neutral', o.danger === false).find('i').attr('class', 'bi bi-' + (o.icon || 'exclamation-triangle'));
    var m = bootstrap.Modal.getOrCreateInstance(el);
    $('#confirmOk').off('click').on('click', function () { done = true; m.hide(); d.resolve(); });
    $(el).off('hidden.bs.modal').one('hidden.bs.modal', function () { if (!done) d.reject(); });
    m.show();
    return d.promise();
  }

  /* ======================================================================
   * Shell: theme, sidebar, keyboard
   * ==================================================================== */
  function applyThemeIcon() {
    var dark = $('html').attr('data-bs-theme') === 'dark';
    $('#themeToggle i').attr('class', 'bi bi-' + (dark ? 'sun' : 'moon-stars'));
  }
  $('#themeToggle').on('click', function () {
    var next = $('html').attr('data-bs-theme') === 'dark' ? 'light' : 'dark';
    $('html').attr('data-bs-theme', next); store('theme', next); applyThemeIcon();
  });
  applyThemeIcon();

  $('#sidebarMiniBtn').on('click', function () {
    var mini = $('html').toggleClass('sb-mini').hasClass('sb-mini');
    store('sidebar', mini ? 'mini' : 'full');
  });
  function closeSidebar() { $('#sidebar').removeClass('open'); $('#sidebarOverlay').removeClass('show'); }
  $('#sidebarToggle').on('click', function () { $('#sidebar').addClass('open'); $('#sidebarOverlay').addClass('show'); });
  $('#sidebarOverlay').on('click', closeSidebar);

  $(document).on('keydown', function (e) {
    var tag = (e.target.tagName || '').toLowerCase();
    var typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
    if (e.key === '/' && !typing && !e.ctrlKey && !e.metaKey) { e.preventDefault(); $('#globalSearch').trigger('focus').trigger('select'); }
    else if (e.key === 'Escape' && typing && e.target.type === 'search') { $(e.target).trigger('blur'); }
  });

  $('#btnLogout').on('click', function () {
    api('POST', '/api/auth/logout', {}).always(function () { window.location.href = '/login'; });
  });

  /* ======================================================================
   * Router
   * ==================================================================== */
  function show(name) {
    S.view = name;
    $('.view').removeClass('active'); $('#view-' + name).addClass('active');
    $('.nav-item').removeClass('active').filter('[data-view="' + name + '"]').addClass('active');
    closeSidebar(); window.scrollTo(0, 0); updateBulkBar();
  }

  function navigate(hash) {
    if (location.hash === hash) { route(); return; }
    location.hash = hash;
  }

  function guardLeave(go) {
    if (S.view === 'form' && F && F.dirty) {
      confirmDialog({ title: 'Discard changes?', body: 'You have unsaved changes in this product form.', ok: 'Discard', icon: 'pencil' }).then(function () { F.dirty = false; go(); });
    } else { go(); }
  }

  $(document).on('click', 'a[href^="#/"]', function (e) {
    var h = $(this).attr('href');
    if (S.view === 'form' && F && F.dirty && h.indexOf('#/add') !== 0 && h.indexOf('#/edit') !== 0) {
      e.preventDefault(); guardLeave(function () { navigate(h); });
    } else if (S.view === 'form' && F && F.dirty && (h === location.hash)) { e.preventDefault(); }
  });

  var loaders = {
    dashboard: function () { loadStats(); loadFolders(); loadRecent(); },
    products: function () { loadFolders(); loadProducts(); },
    folders: function () { loadFolders(); },
    lowstock: function () { loadLow(); },
    media: function () { loadMedia(); },
    settings: function () { loadSettings(); }
  };

  function route() {
    var parts = (location.hash || '#/dashboard').replace(/^#\//, '').split('/');
    var name = parts[0] || 'dashboard';
    if (name === 'add') { openForm(null); return; }
    if (name === 'edit') { var id = parseInt(parts[1], 10); if (id) { openForm(id); return; } name = 'products'; }
    if (VIEWS.indexOf(name) < 0 || name === 'form') name = 'dashboard';
    show(name);
    if (loaders[name]) loaders[name]();
    if (name !== 'form') loadStats(true);
  }
  $(window).on('hashchange', route);
  $(window).on('beforeunload', function (e) {
    if (S.view === 'form' && F && F.dirty) { e.preventDefault(); return (e.returnValue = ''); }
  });

  /* ======================================================================
   * Stats / folders
   * ==================================================================== */
  function loadStats(quiet) {
    return api('GET', '/api/stats').done(function (s) {
      var tot = s.total_products || 0;
      function pct(n) { return tot ? Math.round(n / tot * 100) + '% of catalog' : 'No products yet'; }
      function set(k, v, t, cls) { var $k = $('[data-kpi="' + k + '"]'); $k.find('[data-v]').text(v); $k.find('[data-t]').text(t).attr('class', 'kpi-trend ' + (cls || '')); }
      set('total', tot, s.active + ' active · ' + s.draft + ' draft', s.active ? 'up' : '');
      set('folders', s.active_folders, 'Organised groups', '');
      set('unit', s.unit_items, pct(s.unit_items), '');
      set('gram', s.gram_items, pct(s.gram_items), '');
      set('low', s.low_stock, s.low_stock ? 'Needs restocking' : 'All stocked up', s.low_stock ? 'down' : 'up');
      $('#lowBadge').text(s.low_stock).toggleClass('d-none', !s.low_stock);
    }).fail(function (x) { if (!quiet) fail(x, 'Could not load stats'); });
  }

  function loadFolders() {
    return api('GET', '/api/folders').done(function (r) {
      S.folders = r.folders; S.uncategorised = r.uncategorised;
      renderFolderUI();
    }).fail(function (x) { fail(x, 'Could not load folders'); });
  }

  function renderFolderUI() {
    var total = S.uncategorised; S.folders.forEach(function (f) { total += f.count; });
    // chips
    var chips = '<button class="chip' + (S.f.folder === '' ? ' active' : '') + '" data-folder=""><i class="bi bi-collection"></i> All <span class="n">' + total + '</span></button>';
    S.folders.forEach(function (f) {
      chips += '<button class="chip' + (String(S.f.folder) === String(f.id) ? ' active' : '') + '" data-folder="' + f.id + '"><span class="dot" style="background:' + esc(f.color) + ';margin:0"></span>' + esc(f.name) + ' <span class="n">' + f.count + '</span></button>';
    });
    chips += '<button class="chip' + (S.f.folder === 'none' ? ' active' : '') + '" data-folder="none"><i class="bi bi-inbox"></i> Uncategorised <span class="n">' + S.uncategorised + '</span></button>';
    $('#folderChips').html(chips);

    // folder manager cards
    if (!S.folders.length) {
      $('#folderGrid').html('<div class="empty-state" style="grid-column:1/-1"><i class="bi bi-folder-plus"></i><h5 class="mt-2">No folders yet</h5><p>Create folders like “Shirts” or “Spices” to organise your catalog.</p><button class="btn btn-primary btn-sm" data-act="new-folder">Create first folder</button></div>');
    } else {
      $('#folderGrid').html(S.folders.map(function (f) {
        return '<div class="folder-card" style="--fc:' + esc(f.color) + '" data-id="' + f.id + '"><div class="folder-ico"><i class="bi bi-folder-fill"></i></div>' +
          '<h3>' + esc(f.name) + '</h3><div class="text-secondary small mb-3">' + f.count + ' item' + (f.count === 1 ? '' : 's') + '</div>' +
          '<div class="d-flex gap-1"><button class="btn btn-sm btn-outline-primary flex-grow-1 f-open">Open</button><button class="btn btn-sm btn-icon f-rename" title="Rename"><i class="bi bi-pencil"></i></button><button class="btn btn-sm btn-icon f-del" title="Delete"><i class="bi bi-trash"></i></button></div></div>';
      }).join(''));
    }
    // dashboard list
    $('#dashFolders').html(S.folders.length ? S.folders.slice(0, 7).map(function (f) {
      return '<div class="d-item"><span><span class="dot" style="background:' + esc(f.color) + '"></span>' + esc(f.name) + '</span><span class="tag unit">' + f.count + '</span></div>';
    }).join('') : '<div class="empty-hint">No folders yet.</div>');
    // selects
    fillFolderSelect();
    var opts = '<option value="">— No folder —</option>' + S.folders.map(function (f) { return '<option value="' + f.id + '">' + esc(f.name) + '</option>'; }).join('');
    $('#moveSelect').html(opts);
    $('[data-kpi="folders"] [data-t]').text(S.uncategorised + ' uncategorised product' + (S.uncategorised === 1 ? '' : 's'));
  }

  function fillFolderSelect() {
    var cur = $('#pFolder').val();
    $('#pFolder').html('<option value="">— No folder —</option>' + S.folders.map(function (f) { return '<option value="' + f.id + '">' + esc(f.name) + '</option>'; }).join(''));
    if (cur) $('#pFolder').val(cur);
  }

  $('#folderChips').on('click', '.chip', function () {
    S.f.folder = String($(this).data('folder')); renderFolderUI(); loadProducts();
  });

  /* Folder modal (create / rename) */
  var folderCtx = null;
  function openFolderModal(ctx) {
    folderCtx = ctx || {};
    $('#folderModalTitle').text(folderCtx.id ? 'Rename folder' : 'New folder');
    $('#folderName').val(folderCtx.name || '').removeClass('is-invalid');
    $('#folderColor').val(folderCtx.color || '#6366f1');
    bootstrap.Modal.getOrCreateInstance(document.getElementById('folderModal')).show();
  }
  $('#folderModal').on('shown.bs.modal', function () { $('#folderName').trigger('focus').trigger('select'); });
  $('#folderForm').on('submit', function (e) {
    e.preventDefault();
    var name = $.trim($('#folderName').val());
    if (!name) { $('#folderName').addClass('is-invalid'); return; }
    var $b = $('#folderSave'); busy($b, true);
    var body = { name: name, color: $('#folderColor').val() };
    var req = folderCtx.id ? api('PUT', '/api/folders/' + folderCtx.id, body) : api('POST', '/api/folders', body);
    req.done(function (r) {
      toast(folderCtx.id ? 'Folder renamed' : 'Folder created', 'success');
      bootstrap.Modal.getInstance(document.getElementById('folderModal')).hide();
      var cb = folderCtx.onDone;
      loadFolders().always(function () { if (cb) cb(r.folder); });
      if (S.view === 'products') loadProducts();
    }).fail(function (x) { fail(x, 'Could not save folder'); }).always(function () { busy($b, false); });
  });
  $('#btnNewFolder').on('click', function () { openFolderModal(); });
  $(document).on('click', '[data-act="new-folder"]', function () { openFolderModal(); });
  $('#folderGrid').on('click', '.f-rename', function () {
    var id = +$(this).closest('.folder-card').data('id'); var f = S.folders.filter(function (x) { return x.id === id; })[0];
    openFolderModal(f);
  }).on('click', '.f-del', function () {
    var id = +$(this).closest('.folder-card').data('id'); var f = S.folders.filter(function (x) { return x.id === id; })[0];
    confirmDialog({ title: 'Delete “' + f.name + '”?', body: f.count ? f.count + ' product(s) will be moved to Uncategorised. Products are not deleted.' : 'This folder is empty.', ok: 'Delete folder' }).then(function () {
      api('DELETE', '/api/folders/' + id).done(function () {
        toast('Folder deleted', 'success'); if (String(S.f.folder) === String(id)) S.f.folder = ''; loadFolders(); loadStats(true);
      }).fail(function (x) { fail(x); });
    });
  }).on('click', '.f-open', function () {
    S.f.folder = String($(this).closest('.folder-card').data('id')); navigate('#/products');
  });

  /* ======================================================================
   * Product list (table / grid), filters, bulk
   * ==================================================================== */
  function syncFilterUI() {
    $('#fSearch').val(S.f.q); $('#globalSearch').val(S.f.q);
    $('#fMode button').removeClass('active').filter('[data-mode="' + S.f.mode + '"]').addClass('active');
    $('#fBadge').val(S.f.badge); $('#fStatus').val(S.f.status); $('#fSort').val(S.f.sort);
    $('#viewSwitch button').removeClass('active').filter('[data-layout="' + S.layout + '"]').addClass('active');
  }

  function rebuildBadgeFilter() {
    var labels = {}; Object.keys(PRESET).forEach(function (k) { labels[k] = 1; });
    Object.keys(S.badgeLabels).forEach(function (k) { labels[k] = 1; });
    $('#fBadge').html('<option value="">All badges</option>' + Object.keys(labels).sort().map(function (l) { return '<option>' + esc(l) + '</option>'; }).join('')).val(S.f.badge);
  }

  function skeleton() {
    if (S.layout === 'grid') {
      $('#productsHost').html('<div class="p-grid">' + new Array(8).join('<div class="skeleton sk-card"></div>') + '</div>');
    } else {
      var row = '<div class="sk-row"><div class="skeleton" style="width:46px;height:46px"></div><div class="flex-grow-1"><div class="skeleton mb-2" style="height:12px;width:40%"></div><div class="skeleton" style="height:10px;width:22%"></div></div><div class="skeleton" style="height:14px;width:90px"></div></div>';
      $('#productsHost').html('<div class="table-wrap">' + new Array(7).join(row) + '</div>');
    }
  }

  function loadProducts() {
    skeleton(); syncFilterUI();
    var id = ++S.reqId;
    return api('GET', '/api/products', { folder_id: S.f.folder, mode: S.f.mode, badge: S.f.badge, status: S.f.status, sort: S.f.sort, q: S.f.q })
      .done(function (r) {
        if (id !== S.reqId) return;
        S.products = r.products;
        r.products.forEach(function (p) { p.badges.forEach(function (b) { S.badgeLabels[b.label] = 1; }); });
        rebuildBadgeFilter();
        var keep = {}; r.products.forEach(function (p) { if (S.sel[p.id]) keep[p.id] = true; }); S.sel = keep;
        $('#resultCount').text(r.count);
        renderProducts(); updateBulkBar();
      }).fail(function (x) {
        if (id !== S.reqId) return;
        $('#productsHost').html('<div class="empty-state"><i class="bi bi-wifi-off"></i><h5 class="mt-2">Could not load products</h5><p>' + esc(errText(x)) + '</p><button class="btn btn-primary btn-sm" id="btnRetry">Retry</button></div>');
      });
  }
  $(document).on('click', '#btnRetry', loadProducts);

  function coverThumb(p, cls) {
    return p.cover_url ? '<img class="thumb ' + (cls || '') + '" src="' + esc(p.cover_url) + '" alt="" loading="lazy">' : '<div class="thumb ' + (cls || '') + '"><i class="bi bi-image"></i></div>';
  }
  function badgesHTML(list) {
    return (list || []).map(function (b) { return '<span class="mini-badge" style="background:' + esc(b.color) + '">' + esc(b.label) + '</span>'; }).join('');
  }
  function priceHTML(p) {
    if (p.mode === 'gram') return '<span class="price-line">' + money(p.base_price) + '</span><span class="text-secondary small"> / ' + (p.base_unit === 'kg' ? 'kg' : '100 g') + '</span>';
    return '<span class="price-line">' + money(p.price) + (p.mrp > p.price ? '<s>' + money(p.mrp) + '</s>' : '') + '</span>';
  }
  function stockHTML(p) {
    var txt = p.mode === 'gram' ? weight(p.stock_weight_g) : p.total_units + ' pcs';
    return txt + (p.low_stock ? ' <span class="tag low">Low</span>' : '');
  }
  var STATUS_LABEL = { active: 'Active', draft: 'Draft', out_of_stock: 'Out of stock' };
  function statusTag(p) { return '<span class="tag ' + p.effective_status + '">' + STATUS_LABEL[p.effective_status] + '</span>'; }
  function modeTag(p) { return '<span class="tag ' + p.mode + '"><i class="bi bi-' + (p.mode === 'gram' ? 'basket' : 'tags') + '"></i> ' + (p.mode === 'gram' ? 'Gram' : 'Unit') + '</span>'; }
  function toggleHTML(p) { return '<div class="form-check form-switch m-0" title="Active / Draft"><input class="form-check-input act-toggle" type="checkbox"' + (p.status === 'active' ? ' checked' : '') + '></div>'; }
  function actionsHTML() {
    return '<div class="row-actions"><button class="btn btn-icon act-preview" title="Preview"><i class="bi bi-eye"></i></button><button class="btn btn-icon act-edit" title="Edit"><i class="bi bi-pencil"></i></button><button class="btn btn-icon act-dup" title="Duplicate"><i class="bi bi-copy"></i></button><button class="btn btn-icon danger act-del" title="Delete"><i class="bi bi-trash"></i></button></div>';
  }

  function renderProducts() {
    var list = S.products;
    if (!list.length) {
      var filtered = S.f.q || S.f.folder || S.f.mode || S.f.badge || S.f.status;
      $('#productsHost').html('<div class="empty-state"><i class="bi bi-box-seam"></i><h5 class="mt-2">' + (filtered ? 'No products match your filters' : 'No products yet') + '</h5><p>' + (filtered ? 'Try clearing a filter or search term.' : 'Add your first product to get started.') + '</p>' +
        (filtered ? '<button class="btn btn-outline-primary btn-sm" id="btnClearFilters">Clear filters</button>' : '<a href="#/add" class="btn btn-primary btn-sm"><i class="bi bi-plus-lg me-1"></i>Add Product</a>') + '</div>');
      return;
    }
    if (S.layout === 'grid') {
      $('#productsHost').html('<div class="p-grid">' + list.map(function (p) {
        return '<div class="p-card' + (S.sel[p.id] ? ' selected' : '') + '" data-id="' + p.id + '"><div class="sel-wrap"><input type="checkbox" class="form-check-input sel"' + (S.sel[p.id] ? ' checked' : '') + '></div>' +
          '<div class="cover act-preview">' + (p.cover_url ? '<img src="' + esc(p.cover_url) + '" alt="" loading="lazy">' : '<i class="bi bi-image"></i>') + '<div class="cover-badges">' + badgesHTML(p.badges.slice(0, 3)) + '</div></div>' +
          '<div class="body"><div class="p-name act-preview">' + esc(p.name) + '</div><div class="p-sub">' + esc(p.folder_name || 'Uncategorised') + (p.sku ? ' · ' + esc(p.sku) : '') + '</div><div>' + priceHTML(p) + '</div>' +
          '<div class="d-flex gap-1 flex-wrap align-items-center">' + modeTag(p) + statusTag(p) + '</div><div class="p-sub">Stock: ' + stockHTML(p) + '</div></div>' +
          '<div class="foot">' + toggleHTML(p) + actionsHTML() + '</div></div>';
      }).join('') + '</div>');
    } else {
      var allSel = list.every(function (p) { return S.sel[p.id]; });
      $('#productsHost').html('<div class="table-wrap"><table class="table align-middle"><thead><tr><th style="width:40px"><input type="checkbox" class="form-check-input sel-all"' + (allSel ? ' checked' : '') + '></th><th>Product</th><th>Folder</th><th>Mode</th><th>Price</th><th>Stock</th><th>Badges</th><th>Status</th><th>Active</th><th class="text-end">Actions</th></tr></thead><tbody>' +
        list.map(function (p) {
          return '<tr data-id="' + p.id + '" class="' + (S.sel[p.id] ? 'selected' : '') + '"><td><input type="checkbox" class="form-check-input sel"' + (S.sel[p.id] ? ' checked' : '') + '></td>' +
            '<td><div class="prod-cell">' + coverThumb(p) + '<div><div class="p-name act-preview">' + esc(p.name) + '</div><div class="p-sub">' + esc(p.sku || p.slug) + '</div></div></div></td>' +
            '<td>' + (p.folder_name ? esc(p.folder_name) : '<span class="text-secondary">—</span>') + '</td><td>' + modeTag(p) + '</td><td>' + priceHTML(p) + '</td><td>' + stockHTML(p) + '</td>' +
            '<td style="max-width:170px">' + (badgesHTML(p.badges) || '<span class="text-secondary">—</span>') + '</td><td>' + statusTag(p) + '</td><td>' + toggleHTML(p) + '</td><td>' + actionsHTML() + '</td></tr>';
        }).join('') + '</tbody></table></div>');
    }
  }

  function findRowId(el) { return +$(el).closest('[data-id]').data('id'); }
  function getProduct(id) { return S.products.filter(function (p) { return p.id === id; })[0]; }

  $('#productsHost').on('change', '.sel', function () {
    var id = findRowId(this); if (this.checked) S.sel[id] = true; else delete S.sel[id];
    $(this).closest('[data-id]').toggleClass('selected', this.checked); updateBulkBar();
  }).on('change', '.sel-all', function () {
    var on = this.checked; S.products.forEach(function (p) { if (on) S.sel[p.id] = true; else delete S.sel[p.id]; });
    renderProducts(); updateBulkBar();
  }).on('click', '.act-preview', function () { openPreview(findRowId(this)); })
    .on('click', '.act-edit', function () { navigate('#/edit/' + findRowId(this)); })
    .on('click', '.act-dup', function () {
      var $b = $(this).prop('disabled', true);
      api('POST', '/api/products/' + findRowId(this) + '/duplicate').done(function () { toast('Duplicated as draft', 'success'); refreshProducts(); })
        .fail(function (x) { fail(x); $b.prop('disabled', false); });
    }).on('click', '.act-del', function () {
      var id = findRowId(this), p = getProduct(id);
      confirmDialog({ title: 'Delete product?', body: '“' + (p ? p.name : 'This product') + '” and its photos/video will be permanently removed.', ok: 'Delete' }).then(function () {
        api('DELETE', '/api/products/' + id).done(function () { toast('Deleted', 'success'); delete S.sel[id]; refreshProducts(); }).fail(function (x) { fail(x); });
      });
    }).on('change', '.act-toggle', function () {
      var id = findRowId(this), on = this.checked;
      api('POST', '/api/products/bulk', { ids: [id], action: on ? 'activate' : 'draft' })
        .done(function () { toast(on ? 'Marked active' : 'Marked draft', 'success'); refreshProducts(); })
        .fail(function (x) { fail(x); refreshProducts(); });
    });

  function refreshProducts() { loadProducts(); loadFolders(); loadStats(true); }

  /* Filters */
  $(document).on('click', '#btnClearFilters', function () { S.f = { q: '', folder: '', mode: '', badge: '', status: '', sort: S.f.sort }; renderFolderUI(); loadProducts(); });
  $('#fSearch').on('input', debounce(function () { S.f.q = $.trim($(this).val()); $('#globalSearch').val(S.f.q); loadProducts(); }, 260));
  $('#fMode').on('click', 'button', function () { S.f.mode = String($(this).data('mode')); loadProducts(); });
  $('#fBadge').on('change', function () { S.f.badge = $(this).val(); loadProducts(); });
  $('#fStatus').on('change', function () { S.f.status = $(this).val(); loadProducts(); });
  $('#fSort').on('change', function () { S.f.sort = $(this).val(); loadProducts(); });
  $('#viewSwitch').on('click', 'button', function () {
    S.layout = $(this).data('layout'); store('layout', S.layout);
    $('#viewSwitch button').removeClass('active'); $(this).addClass('active');
    $('#productsHost').fadeOut(100, function () { renderProducts(); $(this).fadeIn(160); });
  });
  $('#globalSearch').on('input', debounce(function () {
    S.f.q = $.trim($(this).val()); $('#fSearch').val(S.f.q);
    if (S.view !== 'products') navigate('#/products'); else loadProducts();
  }, 280));
  $('[data-kpi="unit"]').on('click', function () { S.f.mode = 'unit'; });
  $('[data-kpi="gram"]').on('click', function () { S.f.mode = 'gram'; });
  $('[data-kpi="total"]').on('click', function () { S.f.mode = ''; S.f.status = ''; });

  /* Bulk */
  function selectedIds() { return Object.keys(S.sel).map(Number); }
  function updateBulkBar() {
    var n = selectedIds().length; $('#bulkCount').text(n); $('#bulkBar').toggleClass('show', n > 0 && S.view === 'products');
  }
  function bulkRequest(body, okMsg) {
    api('POST', '/api/products/bulk', body).done(function (r) {
      toast(okMsg.replace('{n}', r.affected), 'success'); S.sel = {}; refreshProducts();
    }).fail(function (x) { fail(x); });
  }
  $('#bulkBar').on('click', '[data-bulk]', function () {
    var act = $(this).data('bulk'), ids = selectedIds();
    if (act === 'clear') { S.sel = {}; renderProducts(); updateBulkBar(); return; }
    if (!ids.length) return;
    if (act === 'activate') bulkRequest({ ids: ids, action: 'activate' }, '{n} product(s) marked active');
    else if (act === 'draft') bulkRequest({ ids: ids, action: 'draft' }, '{n} product(s) marked draft');
    else if (act === 'move') bootstrap.Modal.getOrCreateInstance(document.getElementById('moveModal')).show();
    else if (act === 'delete') {
      confirmDialog({ title: 'Delete ' + ids.length + ' product(s)?', body: 'This permanently removes them along with their media.', ok: 'Delete selected' })
        .then(function () { bulkRequest({ ids: ids, action: 'delete' }, '{n} product(s) deleted'); });
    }
  });
  $('#moveOk').on('click', function () {
    bootstrap.Modal.getInstance(document.getElementById('moveModal')).hide();
    bulkRequest({ ids: selectedIds(), action: 'move', folder_id: $('#moveSelect').val() || 'none' }, '{n} product(s) moved');
  });

  /* ======================================================================
   * Dashboard / low stock / media / settings
   * ==================================================================== */
  function loadRecent() {
    $('#recentList').html(new Array(5).join('<div class="sk-row"><div class="skeleton" style="width:46px;height:46px"></div><div class="skeleton" style="height:12px;width:50%"></div></div>'));
    api('GET', '/api/products', { sort: 'newest' }).done(function (r) {
      var items = r.products.slice(0, 6);
      $('#recentList').html(items.length ? items.map(function (p) {
        return '<div class="r-item" data-id="' + p.id + '">' + coverThumb(p) + '<div class="flex-grow-1"><div class="p-name act-prev">' + esc(p.name) + '</div><div class="p-sub">' + esc(p.folder_name || 'Uncategorised') + ' · ' + (p.mode === 'gram' ? 'Gram' : 'Unit') + '</div></div><div class="text-end">' + priceHTML(p) + '<div>' + statusTag(p) + '</div></div></div>';
      }).join('') : '<div class="empty-state border-0"><i class="bi bi-box-seam"></i><p class="mt-2 mb-2">No products yet.</p><a href="#/add" class="btn btn-primary btn-sm">Add Product</a></div>');
    }).fail(function (x) { fail(x); });
  }
  $('#recentList').on('click', '.act-prev', function () { openPreview(findRowId(this)); });

  function loadLow() {
    $('#lowHost').html('<div class="table-wrap">' + new Array(5).join('<div class="sk-row"><div class="skeleton" style="width:46px;height:46px"></div><div class="skeleton" style="height:12px;width:40%"></div></div>') + '</div>');
    api('GET', '/api/products', { status: 'low_stock', sort: 'name_asc' }).done(function (r) {
      if (!r.products.length) { $('#lowHost').html('<div class="empty-state"><i class="bi bi-check2-circle"></i><h5 class="mt-2">Everything is well stocked</h5><p>No product is below its alert threshold.</p></div>'); return; }
      $('#lowHost').html('<div class="table-wrap"><table class="table align-middle"><thead><tr><th>Product</th><th>Folder</th><th>Stock</th><th>Alert level</th><th>State</th><th class="text-end">Action</th></tr></thead><tbody>' + r.products.map(function (p) {
        return '<tr data-id="' + p.id + '"><td><div class="prod-cell">' + coverThumb(p) + '<div><div class="p-name act-prev">' + esc(p.name) + '</div><div class="p-sub">' + esc(p.sku || p.slug) + '</div></div></div></td><td>' + esc(p.folder_name || '—') + '</td>' +
          '<td><strong>' + (p.mode === 'gram' ? weight(p.stock_weight_g) : p.total_units + ' pcs') + '</strong></td><td>' + (p.mode === 'gram' ? '≤ 500 g' : '≤ ' + p.low_stock_threshold + ' pcs') + '</td>' +
          '<td>' + (p.effective_status === 'out_of_stock' ? '<span class="tag out_of_stock">Out of stock</span>' : '<span class="tag low">Low stock</span>') + '</td>' +
          '<td class="text-end"><button class="btn btn-sm btn-outline-primary act-edit"><i class="bi bi-box-arrow-in-down me-1"></i>Restock</button></td></tr>';
      }).join('') + '</tbody></table></div>');
    }).fail(function (x) { fail(x); });
  }
  $('#lowHost').on('click', '.act-prev', function () { openPreview(findRowId(this)); })
    .on('click', '.act-edit', function () { navigate('#/edit/' + findRowId(this)); });

  function loadMedia() {
    $('#mediaGrid').html(new Array(9).join('<div class="skeleton" style="aspect-ratio:1;border-radius:14px"></div>'));
    api('GET', '/api/media').done(function (r) { S.mediaItems = r.items; renderMedia(); }).fail(function (x) { fail(x); });
  }
  function renderMedia() {
    var items = S.mediaItems.filter(function (m) { return !S.mediaType || m.type === S.mediaType; });
    if (!items.length) { $('#mediaGrid').html('<div class="empty-state" style="grid-column:1/-1"><i class="bi bi-images"></i><p class="mt-2 mb-0">No media uploaded yet.</p></div>'); return; }
    $('#mediaGrid').html(items.map(function (m, i) {
      var el = m.type === 'image' ? '<img class="m-thumb" src="' + esc(m.url) + '" alt="" loading="lazy">' : '<video class="m-thumb" src="' + esc(m.url) + '#t=0.5" preload="metadata" muted></video>';
      return '<div class="media-tile" data-i="' + i + '" data-pid="' + m.product_id + '">' + el + '<span class="m-type"><i class="bi bi-' + (m.type === 'image' ? 'image' : 'camera-video') + '"></i> ' + (m.type === 'image' ? (m.cover ? 'Cover' : 'Photo') : Math.round(m.duration || 0) + 's') + '</span>' +
        '<div class="m-meta"><span title="' + esc(m.product) + '">' + esc(m.product) + '</span><button class="btn btn-icon btn-sm m-copy" title="Copy URL" data-url="' + esc(m.url) + '"><i class="bi bi-clipboard"></i></button></div></div>';
    }).join(''));
  }
  $('#mediaFilter').on('click', 'button', function () {
    S.mediaType = String($(this).data('mtype')); $('#mediaFilter button').removeClass('active'); $(this).addClass('active'); renderMedia();
  });
  $('#mediaGrid').on('click', '.m-thumb', function () { openPreview(+$(this).closest('.media-tile').data('pid')); })
    .on('click', '.m-copy', function (e) {
      e.stopPropagation(); copyText(location.origin + $(this).data('url'));
    });
  function copyText(text) {
    function fallback() {
      var $t = $('<textarea>').val(text).css({ position: 'fixed', opacity: 0 }).appendTo('body'); $t[0].select();
      try { document.execCommand('copy'); toast('Copied', 'success'); } catch (e) { toast('Copy failed', 'danger'); } $t.remove();
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(function () { toast('Copied', 'success'); }, fallback); else fallback();
  }

  function loadSettings() {
    api('GET', '/api/settings').done(function (r) {
      var s = r.settings; $('#sName').val(s.store_name); $('#sEmail').val(s.store_email); $('#sPhone').val(s.store_phone); $('#sAddr').val(s.store_address); $('#sDisplay').val(s.display_name);
      $('#faceState').text(s.has_face ? 'Enrolled' : 'Not enrolled').css('color', s.has_face ? 'var(--ok)' : 'var(--bad)');
    }).fail(function (x) { fail(x); });
  }
  $('#settingsForm').on('submit', function (e) {
    e.preventDefault(); var $b = $('#btnSettings'); busy($b, true);
    api('PUT', '/api/settings', { store_name: $('#sName').val(), store_email: $('#sEmail').val(), store_phone: $('#sPhone').val(), store_address: $('#sAddr').val(), display_name: $('#sDisplay').val() })
      .done(function () { toast('Saved', 'success'); $('#profileName').text($('#sDisplay').val() || 'Admin'); }).fail(function (x) { fail(x); }).always(function () { busy($b, false); });
  });
  $('#pwForm').on('submit', function (e) {
    e.preventDefault(); var $b = $('#btnPw'); busy($b, true);
    api('POST', '/api/auth/change-password', { current: $('#pwCur').val(), 'new': $('#pwNew').val() })
      .done(function () { toast('Password changed', 'success'); $('#pwForm')[0].reset(); }).fail(function (x) { fail(x); }).always(function () { busy($b, false); });
  });

  /* Face re-enrollment */
  var faceReady = false, reStream = null;
  function loadFaceApi() {
    return new Promise(function (res, rej) {
      if (window.faceapi) return res();
      var s = document.createElement('script'); s.src = FACE_CDN; s.onload = res; s.onerror = function () { rej(new Error('Could not load face library')); }; document.head.appendChild(s);
    }).then(function () {
      if (faceReady) return;
      var gl = document.createElement('canvas');
      var backend = (!(gl.getContext('webgl2') || gl.getContext('webgl')) && faceapi.tf)
        ? faceapi.tf.setBackend('cpu').then(function () { return faceapi.tf.ready(); }) : Promise.resolve();
      return backend.then(function () { return Promise.all([faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODELS), faceapi.nets.faceLandmark68Net.loadFromUri(FACE_MODELS), faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODELS)]); }).then(function () { faceReady = true; });
    });
  }
  function reStatus(kind, text) { $('#reStatus').attr('class', 'status-pill s-' + kind).find('span').text(text); }
  $('#btnReenroll').on('click', function () { bootstrap.Modal.getOrCreateInstance(document.getElementById('faceModal')).show(); });
  $('#faceModal').on('hidden.bs.modal', function () { if (reStream) { reStream.getTracks().forEach(function (t) { t.stop(); }); reStream = null; } $('#reFrame').removeClass('scanning matched'); reStatus('idle', 'Press start'); });
  $('#reStart').on('click', async function () {
    var $b = $(this); busy($b, true); reStatus('idle', 'Loading…');
    try {
      await loadFaceApi();
      if (!reStream) { reStream = await navigator.mediaDevices.getUserMedia({ video: { width: 480, height: 480, facingMode: 'user' } }); document.getElementById('reCam').srcObject = reStream; await new Promise(function (r) { setTimeout(r, 700); }); }
      $('#reFrame').addClass('scanning');
      var samples = [], tries = 0, video = document.getElementById('reCam');
      while (samples.length < 3 && tries < 40) {
        tries++;
        var res = await faceapi.detectSingleFace(video, new faceapi.TinyFaceDetectorOptions({ inputSize: 320, scoreThreshold: 0.55 })).withFaceLandmarks().withFaceDescriptor();
        if (res) { samples.push(Array.prototype.slice.call(res.descriptor)); reStatus('scan', 'Captured ' + samples.length + ' / 3'); await new Promise(function (r) { setTimeout(r, 450); }); }
        else { reStatus('warn', 'No face found — center your face'); await new Promise(function (r) { setTimeout(r, 350); }); }
      }
      if (samples.length < 3) throw new Error('Could not capture a clear face. Check lighting and retry.');
      var avg = new Array(128).fill(0); samples.forEach(function (s) { for (var i = 0; i < 128; i++) avg[i] += s[i] / 3; });
      await api('POST', '/api/auth/register-face', { descriptor: avg });
      $('#reFrame').removeClass('scanning').addClass('matched'); reStatus('ok', 'Face enrolled');
      toast('Face re-enrolled', 'success'); loadSettings();
      setTimeout(function () { bootstrap.Modal.getInstance(document.getElementById('faceModal')).hide(); }, 900);
    } catch (err) {
      var msg = err && err.responseJSON ? err.responseJSON.error : (err && err.name === 'NotAllowedError' ? 'Camera permission denied' : (err && err.message) || 'Enrollment failed');
      reStatus('bad', 'Failed'); $('#reFrame').removeClass('scanning'); toast(msg, 'danger');
    } finally { busy($b, false); }
  });

  /* ======================================================================
   * Storefront renderer (shared by live preview + preview modal)
   * ==================================================================== */
  function mdLite(text) {
    var lines = esc(text || '').split(/\r?\n/), out = [], inList = false;
    lines.forEach(function (l) {
      var m = l.match(/^\s*(?:-|•|\*)\s+(.*)$/);
      l = l.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      if (m) { if (!inList) { out.push('<ul>'); inList = true; } out.push('<li>' + m[1].replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>') + '</li>'); }
      else { if (inList) { out.push('</ul>'); inList = false; } out.push(l ? '<div>' + l + '</div>' : '<br>'); }
    });
    if (inList) out.push('</ul>'); return out.join('');
  }

  function stockInfo(mode, total, low, grams) {
    if (mode === 'gram') {
      if (grams <= 0) return { text: 'Out of stock', cls: 'bad' };
      if (grams <= 500) return { text: 'Only ' + weight(grams) + ' left', cls: 'warn' };
      return { text: 'In stock · ' + weight(grams), cls: 'ok' };
    }
    if (total <= 0) return { text: 'Out of stock', cls: 'bad' };
    if (total <= low) return { text: 'Only ' + total + ' left', cls: 'warn' };
    return { text: 'In stock', cls: 'ok' };
  }

  function fromProduct(p) {
    var imgs = p.images.slice().sort(function (a, b) { return (b.is_cover ? 1 : 0) - (a.is_cover ? 1 : 0) || a.position - b.position; }).map(function (i) { return i.url; });
    return { name: p.name, folder_name: p.folder_name, mode: p.mode, badges: p.badges, images: imgs, video_url: p.video_url, description: p.description, price: p.price, mrp: p.mrp, variants: p.variants, base_unit: p.base_unit, base_price: p.base_price, slabs: p.slabs, stock: stockInfo(p.mode, p.total_units, p.low_stock_threshold, p.stock_weight_g) };
  }

  function sfClamp(p, st) {
    st.img = Math.min(Math.max(st.img || 0, 0), Math.max(p.images.length - 1, 0));
    st.variant = Math.min(st.variant || 0, Math.max(p.variants.length - 1, 0));
    st.slab = Math.min(st.slab || 0, Math.max(p.slabs.length - 1, 0));
    st.qty = Math.max(st.qty || 1, 1);
    if (st.tab === 'video' && !p.video_url) st.tab = 'photo';
  }

  function variantLabel(v, i) {
    var t = [v.size, v.color_name].filter(Boolean).join(' · ');
    return t || v.sku || ('Variant ' + (i + 1));
  }

  function storefrontHTML(p, st) {
    sfClamp(p, st);
    var h = '<div class="sf"><div class="sf-gallery">';
    if (p.video_url) h += '<div class="sf-tabs"><button type="button" class="sf-tab' + (st.tab !== 'video' ? ' active' : '') + '" data-tab="photo"><i class="bi bi-images"></i> Photos</button><button type="button" class="sf-tab' + (st.tab === 'video' ? ' active' : '') + '" data-tab="video"><i class="bi bi-play-circle"></i> Video</button></div>';
    h += '<div class="sf-stage">';
    if (st.tab === 'video' && p.video_url) h += '<video src="' + esc(p.video_url) + '" controls playsinline autoplay muted></video>';
    else {
      h += p.images.length ? '<img src="' + esc(p.images[st.img]) + '" alt="">' : '<i class="bi bi-image"></i>';
      if (p.images.length > 1) h += '<button type="button" class="sf-nav sf-prev" aria-label="Previous"><i class="bi bi-chevron-left"></i></button><button type="button" class="sf-nav sf-next" aria-label="Next"><i class="bi bi-chevron-right"></i></button>';
    }
    h += '<div class="sf-badges">' + badgesHTML(p.badges) + '</div></div>';
    if (p.images.length > 1) h += '<div class="sf-thumbs">' + p.images.map(function (u, i) { return '<button type="button" class="sf-thumb' + (i === st.img && st.tab !== 'video' ? ' active' : '') + '" data-i="' + i + '"><img src="' + esc(u) + '" alt=""></button>'; }).join('') + '</div>';
    h += '</div><div class="sf-info"><div class="sf-crumb">Store' + (p.folder_name ? ' / ' + esc(p.folder_name) : '') + ' / <span>' + esc(p.name) + '</span></div><h3 class="sf-title">' + esc(p.name) + '</h3>';

    var price, mrp = 0, unitLabel = '';
    if (p.mode === 'gram') {
      var slab = p.slabs[st.slab];
      price = slab ? slab.price : p.base_price; unitLabel = slab ? ' for ' + weight(slab.grams) : ' per ' + (p.base_unit === 'kg' ? 'kg' : '100 g');
    } else {
      var v = p.variants[st.variant];
      price = (v && v.price !== null && v.price !== '' && v.price != null) ? Number(v.price) : p.price; mrp = p.mrp;
    }
    var off = mrp > price && price > 0 ? Math.round((1 - price / mrp) * 100) : 0;
    h += '<div class="sf-price"><span>' + money(price) + '</span>' + (off ? '<s>' + money(mrp) + '</s><span class="off">' + off + '% off</span>' : '') + (unitLabel ? '<small class="text-secondary" style="font-size:.8rem;font-weight:600">' + unitLabel + '</small>' : '') + '</div>';
    h += '<div class="sf-stock ' + p.stock.cls + ' mt-1"><i class="bi bi-circle-fill" style="font-size:.5rem"></i> ' + esc(p.stock.text) + '</div>';

    if (p.mode === 'unit' && p.variants.length) {
      h += '<div class="sf-label">Choose variant</div><div class="sf-opts">' + p.variants.map(function (v, i) {
        return '<button type="button" class="sf-opt sf-var' + (i === st.variant ? ' active' : '') + (v.stock <= 0 ? ' oos' : '') + '" data-i="' + i + '"><span class="sf-swatch" style="background:' + esc(v.color || '#111') + '"></span>' + esc(variantLabel(v, i)) + '</button>';
      }).join('') + '</div>';
    }
    if (p.mode === 'gram') {
      if (p.slabs.length) {
        h += '<div class="sf-label">Select weight</div><div class="sf-opts">' + p.slabs.map(function (s, i) {
          return '<button type="button" class="sf-opt sf-slab' + (i === st.slab ? ' active' : '') + '" data-i="' + i + '">' + weight(s.grams) + ' <small>' + money(s.price) + '</small></button>';
        }).join('') + '</div>';
      } else { h += '<div class="sf-label">Weight slabs</div><div class="text-secondary small">Add slabs to let customers choose a pack size.</div>'; }
    }
    h += '<div class="sf-label">Quantity</div><div class="sf-qty"><button type="button" class="sf-qminus"><i class="bi bi-dash"></i></button><span>' + st.qty + '</span><button type="button" class="sf-qplus"><i class="bi bi-plus"></i></button></div>';
    h += '<div class="sf-total"><span>Total</span><span>' + money(price * st.qty) + '</span></div>';
    h += '<button type="button" class="btn btn-primary sf-cta" disabled><i class="bi bi-bag-plus me-1"></i>Add to cart</button>';
    if (p.description) h += '<div class="sf-desc">' + mdLite(p.description) + '</div>';
    return h + '</div></div>';
  }

  function renderStorefront($root, p, resetState) {
    if (resetState || !$root.data('st')) $root.data('st', { img: 0, tab: 'photo', variant: 0, slab: 0, qty: 1 });
    $root.data('p', p).html(storefrontHTML(p, $root.data('st')));
  }
  function bindStorefront($root) {
    function again() {
      $root.html(storefrontHTML($root.data('p'), $root.data('st')));
      // the clicked control was replaced; keep focus inside the modal so Esc still closes it
      var modal = $root.closest('.modal')[0];
      if (modal && (!document.activeElement || document.activeElement === document.body)) modal.focus({ preventScroll: true });
    }
    $root.on('click', '.sf-prev', function () { var st = $root.data('st'), n = $root.data('p').images.length; st.img = (st.img - 1 + n) % n; again(); })
      .on('click', '.sf-next', function () { var st = $root.data('st'), n = $root.data('p').images.length; st.img = (st.img + 1) % n; again(); })
      .on('click', '.sf-thumb', function () { var st = $root.data('st'); st.img = +$(this).data('i'); st.tab = 'photo'; again(); })
      .on('click', '.sf-tab', function () { $root.data('st').tab = $(this).data('tab'); again(); })
      .on('click', '.sf-var', function () { $root.data('st').variant = +$(this).data('i'); again(); })
      .on('click', '.sf-slab', function () { $root.data('st').slab = +$(this).data('i'); again(); })
      .on('click', '.sf-qminus', function () { var st = $root.data('st'); st.qty = Math.max(1, st.qty - 1); again(); })
      .on('click', '.sf-qplus', function () { var st = $root.data('st'); st.qty = Math.min(99, st.qty + 1); again(); });
  }
  bindStorefront($('#previewBody'));
  bindStorefront($('#livePreview'));

  /* Preview modal */
  function openPreview(id) {
    S.previewId = id;
    $('#previewBody').html('<div class="p-4"><div class="skeleton" style="height:340px"></div></div>');
    bootstrap.Modal.getOrCreateInstance(document.getElementById('previewModal')).show();
    api('GET', '/api/products/' + id).done(function (r) { showPreviewProduct(r.product); })
      .fail(function (x) { fail(x); bootstrap.Modal.getInstance(document.getElementById('previewModal')).hide(); });
  }
  function showPreviewProduct(product) {
    S.previewId = product.id;
    renderStorefront($('#previewBody'), fromProduct(product), true);
    bootstrap.Modal.getOrCreateInstance(document.getElementById('previewModal')).show();
  }
  $('#previewModal').on('hidden.bs.modal', function () { $('#previewBody').empty(); });
  $('#previewEdit').on('click', function () {
    var id = S.previewId; bootstrap.Modal.getInstance(document.getElementById('previewModal')).hide();
    $('#previewModal').one('hidden.bs.modal', function () { navigate('#/edit/' + id); });
  });

  /* ======================================================================
   * Product form
   * ==================================================================== */
  function newForm() {
    return { id: null, mode: 'unit', baseUnit: 'g', images: [], coverKey: null, video: null, removeVideo: false, badges: [], variants: [], slabs: [], slugTouched: false, dirty: false, seq: 0, dragKey: null };
  }

  function openForm(id) {
    show('form');
    $('.nav-item').removeClass('active').filter(id ? '[data-view="products"]' : '[data-view="form"]').addClass('active');
    $('#formTitle').text(id ? 'Edit Product' : 'Add Product');
    resetForm();
    loadFolders().always(function () {
      fillFolderSelect();
      if (!id) { refreshAll(); return; }
      api('GET', '/api/products/' + id).done(function (r) { fillForm(r.product); })
        .fail(function (x) { fail(x, 'Product not found'); navigate('#/products'); });
    });
  }

  function resetForm() {
    if (F) { F.images.forEach(function (i) { if (i.file) URL.revokeObjectURL(i.url); }); if (F.video && F.video.file) URL.revokeObjectURL(F.video.url); }
    F = newForm();
    $('#productForm')[0].reset();
    $('#pStock').val(0); $('#pLow').val(5); $('#pLowNum').val(5); $('#pStockW').val(0);
    $('#productForm .is-invalid').removeClass('is-invalid');
    refreshAll(true);
  }

  function fillForm(p) {
    F.id = p.id; F.mode = p.mode; F.baseUnit = p.base_unit === 'kg' ? 'kg' : 'g'; F.slugTouched = true;
    $('#pName').val(p.name); $('#pSlug').val(p.slug); $('#pFolder').val(p.folder_id || ''); $('#pStatus').val(p.status); $('#pDesc').val(p.description);
    $('#pSku').val(p.sku); $('#pPrice').val(p.price || ''); $('#pMrp').val(p.mrp || ''); $('#pStock').val(p.stock_qty);
    $('#pLow').val(p.low_stock_threshold); $('#pLowNum').val(p.low_stock_threshold);
    $('#pBasePrice').val(p.base_price || '');
    $('#pStockW').val(F.baseUnit === 'kg' ? +(p.stock_weight_g / 1000).toFixed(3) : p.stock_weight_g);
    F.badges = p.badges.slice();
    F.variants = p.variants.map(function (v) { return { size: v.size, color: v.color, color_name: v.color_name, sku: v.sku, price: v.price == null ? '' : v.price, stock: v.stock }; });
    F.slabs = p.slabs.map(function (s) { var kg = s.grams >= 1000 && s.grams % 1000 === 0; return { qty: kg ? s.grams / 1000 : s.grams, unit: kg ? 'kg' : 'g', price: s.price }; });
    p.images.forEach(function (i) { var k = ++F.seq; F.images.push({ key: k, id: i.id, url: i.url }); if (i.is_cover) F.coverKey = k; });
    if (F.coverKey == null && F.images.length) F.coverKey = F.images[0].key;
    if (p.video_url) F.video = { url: p.video_url, duration: p.video_duration };
    refreshAll(true);
    F.dirty = false;
  }

  function markDirty() { if (F) F.dirty = true; }

  function refreshAll(skipPreview) {
    applyModeUI(true); renderBadges(); renderVariants(); renderSlabs(); renderImages(); renderVideo(); syncDerived();
    if (!skipPreview || true) updatePreview();
  }

  /* ---- derived UI (discount, stock bar, counters) ---- */
  function syncDerived() {
    var price = num('#pPrice'), mrp = num('#pMrp');
    if (mrp > price && price > 0) $('#discBadge').text(Math.round((1 - price / mrp) * 100) + '% OFF').removeClass('d-none'); else $('#discBadge').addClass('d-none');
    $('#descCount').text($('#pDesc').val().length);
    $('#lowLabel').text($('#pLowNum').val() || 0);
    var hasV = F.variants.length > 0;
    if (hasV) { var tot = F.variants.reduce(function (a, v) { return a + (parseInt(v.stock, 10) || 0); }, 0); $('#stockHint').removeClass('d-none').text('Variant stock total: ' + tot + ' (used instead of this value)'); } else { $('#stockHint').addClass('d-none'); }
    var grams = stockGrams(), pctW = Math.min(100, grams / 10000 * 100);
    $('#stockBarFill').css({ width: pctW + '%', background: grams <= 500 ? 'var(--bad)' : (grams <= 2000 ? 'var(--warn)' : 'var(--ok)') });
    $('#stockBarText').text(weight(grams) + ' in stock');
    $('#variantEmpty').toggleClass('d-none', hasV); $('#variantHead').toggleClass('d-none', !hasV);
    $('#slabEmpty').toggleClass('d-none', F.slabs.length > 0);
  }
  function stockGrams() { var v = num('#pStockW'); return F.baseUnit === 'kg' ? v * 1000 : v; }

  /* ---- sales mode ---- */
  function applyModeUI(instant) {
    $('#modeCards .mode-card').removeClass('active').filter('[data-mode="' + F.mode + '"]').addClass('active');
    var $show = F.mode === 'unit' ? $('#unitFields') : $('#gramFields'), $hide = F.mode === 'unit' ? $('#gramFields') : $('#unitFields');
    $('#unitFields,#gramFields').removeClass('d-none');
    if (instant) { $show.stop(true, true).show(); $hide.stop(true, true).hide(); } else { $hide.stop(true, true).slideUp(180, function () { $show.stop(true, true).slideDown(220); }); }
    $('#baseUnitPills button').removeClass('active').filter('[data-unit="' + F.baseUnit + '"]').addClass('active');
    $('#basePriceLabel').text(F.baseUnit === 'kg' ? '(₹ per 1 kg)' : '(₹ per 100 g)');
    $('#stockWUnit').text(F.baseUnit);
  }
  $('#modeCards').on('click', '.mode-card', function () {
    var m = $(this).data('mode'); if (m === F.mode) return; F.mode = m; markDirty(); applyModeUI(false); updatePreview();
  });
  $('#baseUnitPills').on('click', 'button', function () {
    var u = $(this).data('unit'); if (u === F.baseUnit) return;
    var grams = stockGrams(); F.baseUnit = u; $('#pStockW').val(u === 'kg' ? +(grams / 1000).toFixed(3) : +grams.toFixed(1));
    markDirty(); applyModeUI(true); syncDerived(); updatePreview();
  });

  /* ---- basic inputs ---- */
  $('#productForm').on('input change', 'input, select, textarea', function () {
    if ($(this).hasClass('is-invalid')) $(this).removeClass('is-invalid');
    if ($(this).is('.vr-in, .sl-in, #customBadgeLabel, #customBadgeColor, #imgInput, #vidInput')) return;
    markDirty(); syncDerived(); updatePreview();
  });
  $('#pName').on('input', function () { if (!F.slugTouched) $('#pSlug').val(slugify($(this).val())); });
  $('#pSlug').on('input', function () { F.slugTouched = true; });
  $('#btnGenSku').on('click', function () {
    var pre = ($('#pName').val().replace(/[^a-z]/gi, '').slice(0, 3) || 'SKU').toUpperCase();
    $('#pSku').val(pre + '-' + Math.floor(1000 + Math.random() * 9000)); markDirty(); toast('SKU generated', 'info');
  });
  $('#stockMinus').on('click', function () { $('#pStock').val(Math.max(0, (parseInt($('#pStock').val(), 10) || 0) - 1)).trigger('input'); });
  $('#stockPlus').on('click', function () { $('#pStock').val((parseInt($('#pStock').val(), 10) || 0) + 1).trigger('input'); });
  $('#pLow').on('input', function () { $('#pLowNum').val(this.value); });
  $('#pLowNum').on('input', function () { $('#pLow').val(Math.min(100, this.value || 0)); });

  /* formatting toolbar */
  $('.fmt-bar').on('click', '[data-fmt]', function () {
    var ta = $('#pDesc')[0], s = ta.selectionStart, e = ta.selectionEnd, v = ta.value, sel = v.slice(s, e);
    if ($(this).data('fmt') === 'bold') {
      var ins = '**' + (sel || 'bold text') + '**'; ta.value = v.slice(0, s) + ins + v.slice(e);
      ta.setSelectionRange(s + 2, s + ins.length - 2);
    } else {
      var block = (sel || 'List item').split('\n').map(function (l) { return '- ' + l.replace(/^\s*[-•*]\s+/, ''); }).join('\n');
      var pre = s > 0 && v[s - 1] !== '\n' ? '\n' : ''; ta.value = v.slice(0, s) + pre + block + v.slice(e);
      ta.setSelectionRange(s + pre.length, s + pre.length + block.length);
    }
    ta.focus(); $(ta).trigger('input');
  });

  /* ---- folder quick create ---- */
  $('#btnQuickFolder').on('click', function () {
    openFolderModal({ onDone: function (f) { fillFolderSelect(); $('#pFolder').val(f.id); markDirty(); updatePreview(); } });
  });

  /* ---- badges ---- */
  function hasBadge(l) { return F.badges.some(function (b) { return b.label.toLowerCase() === l.toLowerCase(); }); }
  function renderBadges() {
    $('#badgePresets').html(Object.keys(PRESET).map(function (l) {
      return '<button type="button" class="badge-toggle' + (hasBadge(l) ? ' on' : '') + '" style="--bc:' + esc(PRESET[l]) + '" data-label="' + esc(l) + '" data-color="' + esc(PRESET[l]) + '">' + esc(l) + '</button>';
    }).join(''));
    $('#badgeCustomList').html(F.badges.filter(function (b) { return !PRESET[b.label]; }).map(function (b) {
      return '<span class="badge-toggle on" style="--bc:' + esc(b.color) + '">' + esc(b.label) + ' <i class="bi bi-x-lg x" data-rm="' + esc(b.label) + '" role="button" title="Remove"></i></span>';
    }).join(''));
  }
  $('#badgePresets').on('click', '.badge-toggle', function () {
    var l = $(this).data('label');
    if (hasBadge(l)) F.badges = F.badges.filter(function (b) { return b.label !== l; }); else F.badges.push({ label: l, color: $(this).data('color') });
    markDirty(); renderBadges(); updatePreview();
  });
  $('#badgeCustomList').on('click', '[data-rm]', function () {
    var l = $(this).data('rm'); F.badges = F.badges.filter(function (b) { return b.label !== l; }); markDirty(); renderBadges(); updatePreview();
  });
  function addCustomBadge() {
    var l = $.trim($('#customBadgeLabel').val());
    if (!l) { $('#customBadgeLabel').addClass('is-invalid'); return; }
    if (hasBadge(l)) { toast('Badge already added', 'warning'); return; }
    if (F.badges.length >= 12) { toast('Max 12 badges', 'warning'); return; }
    F.badges.push({ label: l.slice(0, 24), color: $('#customBadgeColor').val() }); $('#customBadgeLabel').val('');
    markDirty(); renderBadges(); updatePreview();
  }
  $('#btnAddBadge').on('click', addCustomBadge);
  $('#customBadgeLabel').on('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); addCustomBadge(); } });

  /* ---- variants ---- */
  function renderVariants() {
    $('#variantRows').html(F.variants.map(function (v, i) {
      return '<div class="variant-row variant-grid" data-i="' + i + '">' +
        '<input class="form-control form-control-sm vr-in" data-k="size" list="sizeList" placeholder="Size" value="' + esc(v.size) + '" maxlength="20">' +
        '<div class="color-pick"><input type="color" class="form-control form-control-color vr-in" data-k="color" value="' + esc(v.color || '#111827') + '"><input class="form-control form-control-sm vr-in" data-k="color_name" placeholder="Colour name" value="' + esc(v.color_name) + '" maxlength="30"></div>' +
        '<input class="form-control form-control-sm vr-in" data-k="sku" placeholder="Variant SKU" value="' + esc(v.sku) + '" maxlength="60">' +
        '<input type="number" min="0" step="0.01" class="form-control form-control-sm vr-in" data-k="price" placeholder="Same as base" value="' + esc(v.price) + '">' +
        '<input type="number" min="0" step="1" class="form-control form-control-sm vr-in" data-k="stock" value="' + esc(v.stock) + '">' +
        '<button type="button" class="btn btn-icon danger vr-x" title="Remove"><i class="bi bi-x-lg"></i></button></div>';
    }).join(''));
  }
  $('#btnAddVariant').on('click', function () {
    if (F.variants.length >= 60) { toast('Max 60 variants', 'warning'); return; }
    F.variants.push({ size: '', color: '#111827', color_name: '', sku: '', price: '', stock: 0 }); markDirty(); renderVariants(); syncDerived(); updatePreview();
    $('#variantRows .variant-row:last .vr-in:first').trigger('focus');
  });
  $('#variantRows').on('input change', '.vr-in', function () {
    var i = +$(this).closest('.variant-row').data('i'); F.variants[i][$(this).data('k')] = $(this).val(); markDirty(); syncDerived(); updatePreview();
  }).on('click', '.vr-x', function () {
    F.variants.splice(+$(this).closest('.variant-row').data('i'), 1); markDirty(); renderVariants(); syncDerived(); updatePreview();
  });

  /* ---- weight slabs ---- */
  function renderSlabs() {
    $('#slabRows').html(F.slabs.map(function (s, i) {
      return '<div class="slab-row" data-i="' + i + '"><div class="input-group input-group-sm"><input type="number" min="0" step="any" class="form-control sl-in" data-k="qty" value="' + esc(s.qty) + '" placeholder="Qty"><select class="form-select sl-in" data-k="unit" style="max-width:76px"><option value="g"' + (s.unit === 'g' ? ' selected' : '') + '>g</option><option value="kg"' + (s.unit === 'kg' ? ' selected' : '') + '>kg</option></select></div>' +
        '<div class="input-group input-group-sm"><span class="input-group-text">₹</span><input type="number" min="0" step="0.01" class="form-control sl-in" data-k="price" value="' + esc(s.price) + '" placeholder="Price"></div>' +
        '<button type="button" class="btn btn-icon danger sl-x" title="Remove"><i class="bi bi-x-lg"></i></button></div>';
    }).join(''));
  }
  $('#btnAddSlab').on('click', function () {
    if (F.slabs.length >= 20) { toast('Max 20 slabs', 'warning'); return; }
    F.slabs.push({ qty: '', unit: 'g', price: '' }); markDirty(); renderSlabs(); syncDerived();
    $('#slabRows .slab-row:last .sl-in:first').trigger('focus');
  });
  $('#slabRows').on('input change', '.sl-in', function () {
    var i = +$(this).closest('.slab-row').data('i'); F.slabs[i][$(this).data('k')] = $(this).val(); markDirty(); updatePreview();
  }).on('click', '.sl-x', function () {
    F.slabs.splice(+$(this).closest('.slab-row').data('i'), 1); markDirty(); renderSlabs(); syncDerived(); updatePreview();
  });
  $('#btnAutoSlabs').on('click', function () {
    var base = num('#pBasePrice');
    if (base <= 0) { $('#pBasePrice').addClass('is-invalid').trigger('focus'); toast('Enter a base price first', 'warning'); return; }
    var per100 = F.baseUnit === 'kg' ? base / 10 : base;
    function r(x) { return x >= 20 ? Math.round(x / 5) * 5 : Math.round(x * 100) / 100; }
    F.slabs = [[100, 1], [250, 0.93], [500, 0.89], [1000, 0.84]].map(function (d) {
      return { qty: d[0] === 1000 ? 1 : d[0], unit: d[0] === 1000 ? 'kg' : 'g', price: r(per100 * d[0] / 100 * d[1]) };
    });
    markDirty(); renderSlabs(); syncDerived(); updatePreview(); toast('Standard slabs filled', 'success');
  });
  function slabsClean() {
    var seen = {}, out = [];
    F.slabs.forEach(function (s) {
      var q = parseFloat(s.qty), p = parseFloat(s.price); if (!(q > 0) || !isFinite(p) || p < 0) return;
      var g = s.unit === 'kg' ? q * 1000 : q; if (seen[g]) return; seen[g] = 1; out.push({ grams: g, price: p });
    });
    return out.sort(function (a, b) { return a.grams - b.grams; });
  }

  /* ---- images ---- */
  function renderImages() {
    var n = F.images.length;
    $('#imgCounter').text(n + ' / ' + MAX_IMG + ' Photos').toggleClass('full', n >= MAX_IMG);
    $('#imgDrop').toggleClass('locked', n >= MAX_IMG);
    $('#imgGrid').html(F.images.map(function (im) {
      var cover = im.key === F.coverKey;
      return '<div class="img-card' + (cover ? ' cover' : '') + '" draggable="true" data-key="' + im.key + '"><img src="' + esc(im.url) + '" alt="">' +
        (cover ? '<span class="cover-tag">COVER</span>' : '') + '<span class="ic-btn handle" title="Drag to reorder"><i class="bi bi-grip-vertical"></i></span>' +
        '<div class="ic-bar"><button type="button" class="ic-btn star' + (cover ? ' on' : '') + '" title="Set as cover"><i class="bi bi-star-fill"></i></button><button type="button" class="ic-btn del" title="Delete"><i class="bi bi-trash"></i></button></div></div>';
    }).join(''));
  }
  function addImageFiles(fileList) {
    var added = 0, over = false;
    Array.prototype.slice.call(fileList).forEach(function (f) {
      if (F.images.length >= MAX_IMG) { over = true; return; }
      if (['image/jpeg', 'image/png', 'image/webp'].indexOf(f.type) < 0) { toast(f.name + ': only JPG, PNG or WEBP', 'warning'); return; }
      if (f.size > MAX_IMG_MB * 1024 * 1024) { toast(f.name + ' is larger than ' + MAX_IMG_MB + ' MB', 'warning'); return; }
      var k = ++F.seq; F.images.push({ key: k, file: f, url: URL.createObjectURL(f) }); if (F.coverKey == null) F.coverKey = k; added++;
    });
    if (over) toast('Max 5 images reached', 'warning');
    if (added) { markDirty(); renderImages(); updatePreview(); }
  }
  function dzFiles(e) { var dt = e.originalEvent.dataTransfer; return dt && dt.types && Array.prototype.indexOf.call(dt.types, 'Files') >= 0 ? dt.files : null; }
  $('#imgDrop').on('click', function () { if (F.images.length >= MAX_IMG) { toast('Max 5 images reached', 'warning'); return; } $('#imgInput').trigger('click'); })
    .on('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $(this).trigger('click'); } })
    .on('dragenter dragover', function (e) { if (dzFiles(e)) { e.preventDefault(); if (F.images.length < MAX_IMG) $(this).addClass('over'); } })
    .on('dragleave drop', function () { $(this).removeClass('over'); })
    .on('drop', function (e) { var f = dzFiles(e); if (f) { e.preventDefault(); addImageFiles(f); } });
  $('#imgInput').on('click', function (e) { e.stopPropagation(); }).on('change', function () { addImageFiles(this.files); this.value = ''; });

  $('#imgGrid').on('click', '.star', function () {
    F.coverKey = +$(this).closest('.img-card').data('key'); markDirty(); renderImages(); updatePreview(); toast('Cover photo set', 'success');
  }).on('click', '.del', function () {
    var k = +$(this).closest('.img-card').data('key'), idx = F.images.findIndex(function (i) { return i.key === k; });
    if (idx < 0) return; if (F.images[idx].file) URL.revokeObjectURL(F.images[idx].url); F.images.splice(idx, 1);
    if (F.coverKey === k) F.coverKey = F.images.length ? F.images[0].key : null;
    markDirty(); renderImages(); updatePreview();
  }).on('dragstart', '.img-card', function (e) {
    F.dragKey = +$(this).data('key'); $(this).addClass('dragging');
    e.originalEvent.dataTransfer.effectAllowed = 'move'; e.originalEvent.dataTransfer.setData('text/plain', String(F.dragKey));
  }).on('dragover', '.img-card', function (e) { if (F.dragKey != null) { e.preventDefault(); e.originalEvent.dataTransfer.dropEffect = 'move'; $(this).addClass('drop-target'); } })
    .on('dragleave', '.img-card', function () { $(this).removeClass('drop-target'); })
    .on('drop', '.img-card', function (e) {
      if (F.dragKey == null) return; e.preventDefault(); e.stopPropagation();
      var to = +$(this).data('key'), from = F.dragKey; F.dragKey = null;
      if (from === to) { renderImages(); return; }
      var fi = F.images.findIndex(function (i) { return i.key === from; }), ti = F.images.findIndex(function (i) { return i.key === to; });
      var moved = F.images.splice(fi, 1)[0]; F.images.splice(ti, 0, moved); markDirty(); renderImages(); updatePreview();
    }).on('dragend', '.img-card', function () { F.dragKey = null; $('#imgGrid .img-card').removeClass('dragging drop-target'); });

  /* ---- video ---- */
  function vidPill(kind, text, icon) { $('#vidStatus').attr('class', 'status-pill sm s-' + kind).html('<i class="bi bi-' + icon + '"></i> <span></span>').find('span').text(text); }
  function renderVideo() {
    var v = F.video;
    $('#vidDrop').toggleClass('d-none', !!v); $('#vidPreview').toggleClass('d-none', !v);
    if (v) {
      var $v = $('#vidPreview video'); if ($v.attr('src') !== v.url) $v.attr('src', v.url);
      vidPill('ok', v.duration != null ? 'Duration ' + (+v.duration).toFixed(1) + ' s ✓' : 'Duration unknown (checked on save)', 'check-circle-fill');
    } else { $('#vidPreview video').removeAttr('src'); vidPill('idle', 'Max 1 video · 20 s', 'film'); }
  }
  function acceptVideo(file, url, duration) {
    if (F.video && F.video.file) URL.revokeObjectURL(F.video.url);
    F.video = { file: file, url: url, duration: duration }; F.removeVideo = false; markDirty(); renderVideo(); updatePreview();
    toast('Video attached', 'success');
  }
  function setVideoFile(file) {
    if (['video/mp4', 'video/webm'].indexOf(file.type) < 0) { toast('Only MP4 or WEBM videos are allowed', 'warning'); vidPill('bad', 'Unsupported format', 'x-circle-fill'); return; }
    if (file.size > MAX_VID_MB * 1024 * 1024) { toast('Video is larger than ' + MAX_VID_MB + ' MB', 'warning'); vidPill('bad', 'File too large', 'x-circle-fill'); return; }
    var url = URL.createObjectURL(file), v = document.createElement('video'); v.preload = 'metadata'; v.muted = true;
    function finish(d) {
      if (isFinite(d) && d > MAX_VID_S + 0.05) {
        vidPill('bad', 'Detected ' + d.toFixed(1) + ' s — max is 20 s', 'x-circle-fill'); toast('Video > 20s', 'danger'); URL.revokeObjectURL(url); return;
      }
      acceptVideo(file, url, isFinite(d) ? d : null);
    }
    v.onloadedmetadata = function () {
      if (v.duration === Infinity) { v.currentTime = 1e101; v.ontimeupdate = function () { v.ontimeupdate = null; var d = v.duration; v.currentTime = 0; finish(d); }; }
      else finish(v.duration);
    };
    v.onerror = function () { toast('Could not read this video file', 'danger'); vidPill('bad', 'Unreadable video', 'x-circle-fill'); URL.revokeObjectURL(url); };
    vidPill('scan', 'Checking duration…', 'hourglass-split'); v.src = url;
  }
  $('#vidDrop').on('click', function () { $('#vidInput').trigger('click'); })
    .on('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $(this).trigger('click'); } })
    .on('dragenter dragover', function (e) { if (dzFiles(e)) { e.preventDefault(); $(this).addClass('over'); } })
    .on('dragleave drop', function () { $(this).removeClass('over'); })
    .on('drop', function (e) { var f = dzFiles(e); if (f && f.length) { e.preventDefault(); if (f.length > 1) toast('Only 1 video allowed — using the first', 'warning'); setVideoFile(f[0]); } });
  $('#vidInput').on('click', function (e) { e.stopPropagation(); }).on('change', function () { if (this.files[0]) setVideoFile(this.files[0]); this.value = ''; });
  $('#btnReplaceVideo').on('click', function () { $('#vidInput').trigger('click'); });
  $('#btnRemoveVideo').on('click', function () {
    if (F.video && F.video.file) URL.revokeObjectURL(F.video.url);
    if (F.video && !F.video.file) F.removeVideo = true; F.video = null; markDirty(); renderVideo(); updatePreview(); toast('Video removed', 'info');
  });

  /* ---- live preview ---- */
  function previewData() {
    var cover = F.images.filter(function (i) { return i.key === F.coverKey; })[0];
    var imgs = F.images.slice().sort(function (a, b) { return (b === cover ? 1 : 0) - (a === cover ? 1 : 0); }).map(function (i) { return i.url; });
    var fid = $('#pFolder').val(), folder = S.folders.filter(function (f) { return String(f.id) === String(fid); })[0];
    var vt = F.variants.reduce(function (a, v) { return a + (parseInt(v.stock, 10) || 0); }, 0);
    var total = F.variants.length ? vt : (parseInt($('#pStock').val(), 10) || 0);
    var variants = F.variants.map(function (v) { return { size: v.size, color: v.color, color_name: v.color_name, sku: v.sku, price: v.price === '' ? null : parseFloat(v.price), stock: parseInt(v.stock, 10) || 0 }; });
    return {
      name: $.trim($('#pName').val()) || 'Product name', folder_name: folder ? folder.name : null, mode: F.mode, badges: F.badges, images: imgs, video_url: F.video ? F.video.url : null,
      description: $('#pDesc').val(), price: num('#pPrice'), mrp: num('#pMrp'), variants: variants, base_unit: F.baseUnit, base_price: num('#pBasePrice'), slabs: slabsClean(),
      stock: stockInfo(F.mode, total, parseInt($('#pLowNum').val(), 10) || 0, stockGrams())
    };
  }
  function updatePreview() { if (F) renderStorefront($('#livePreview'), previewData(), false); }
  $('#previewDevice').on('click', 'button', function () {
    $('#previewDevice button').removeClass('active'); $(this).addClass('active');
    $('#liveWrap').toggleClass('mobile', $(this).data('device') === 'mobile').toggleClass('desktop', $(this).data('device') !== 'mobile');
  });

  /* ---- validate + save ---- */
  function bad(sel, msg) { $(sel).addClass('is-invalid').trigger('focus'); return msg; }
  function validateForm() {
    if (!$.trim($('#pName').val())) return bad('#pName', 'Product name is required');
    if (F.mode === 'unit') {
      if (num('#pPrice') <= 0) return bad('#pPrice', 'Price per unit must be greater than 0');
      if (num('#pMrp') > 0 && num('#pMrp') < num('#pPrice')) return bad('#pMrp', 'MRP cannot be lower than the price');
    } else {
      if (num('#pBasePrice') <= 0) return bad('#pBasePrice', 'Base price must be greater than 0');
      var raw = F.slabs.filter(function (s) { return s.qty !== '' || s.price !== ''; }).length;
      if (raw !== slabsClean().length) return 'Some weight slabs are incomplete or duplicated';
    }
    if (F.images.length > MAX_IMG) return 'Max 5 images reached';
    return null;
  }

  function buildFormData() {
    var fd = new FormData();
    fd.append('name', $.trim($('#pName').val())); fd.append('slug', $.trim($('#pSlug').val()));
    fd.append('description', $('#pDesc').val()); fd.append('folder_id', $('#pFolder').val() || ''); fd.append('status', $('#pStatus').val());
    fd.append('mode', F.mode); fd.append('badges', JSON.stringify(F.badges));
    fd.append('sku', $.trim($('#pSku').val())); fd.append('price', num('#pPrice')); fd.append('mrp', num('#pMrp'));
    fd.append('stock_qty', parseInt($('#pStock').val(), 10) || 0); fd.append('low_stock_threshold', parseInt($('#pLowNum').val(), 10) || 0);
    fd.append('variants', JSON.stringify(F.variants.map(function (v) { return { size: v.size, color: v.color, color_name: v.color_name, sku: v.sku, price: v.price === '' ? null : v.price, stock: v.stock }; })));
    fd.append('base_unit', F.baseUnit); fd.append('base_price', num('#pBasePrice')); fd.append('stock_weight_g', stockGrams());
    fd.append('slabs', JSON.stringify(slabsClean()));
    var n = 0, coverIdx = 0;
    var manifest = F.images.map(function (im, i) {
      if (im.key === F.coverKey) coverIdx = i;
      if (im.file) { fd.append('new_images', im.file, im.file.name); return { 'new': n++ }; }
      return { id: im.id };
    });
    fd.append('images_manifest', JSON.stringify(manifest)); fd.append('cover_index', coverIdx);
    if (F.video && F.video.file) { fd.append('video', F.video.file, F.video.file.name); if (F.video.duration != null) fd.append('video_duration', F.video.duration); }
    if (F.removeVideo) fd.append('remove_video', '1');
    return fd;
  }

  function saveProduct() {
    var err = validateForm(); if (err) { toast(err, 'warning'); return; }
    var $b = $('#btnSave'); busy($b, true);
    var editing = !!F.id;
    api(editing ? 'PUT' : 'POST', editing ? '/api/products/' + F.id : '/api/products', buildFormData()).done(function (r) {
      F.dirty = false; toast('Saved', 'success');
      navigate('#/products');
      setTimeout(function () { showPreviewProduct(r.product); }, 250);
    }).fail(function (x) { fail(x, 'Could not save product'); }).always(function () { busy($b, false); });
  }
  $('#btnSave').on('click', saveProduct);
  $('#productForm').on('submit', function (e) { e.preventDefault(); saveProduct(); });
  $('#btnCancelForm').on('click', function () { guardLeave(function () { navigate('#/products'); }); });

  /* ======================================================================
   * Boot
   * ==================================================================== */
  $('body').append('<datalist id="sizeList"><option>S</option><option>M</option><option>L</option><option>XL</option><option>XXL</option><option>Free Size</option></datalist>');
  rebuildBadgeFilter(); syncFilterUI();
  F = newForm();
  if (!location.hash) location.hash = '#/dashboard'; else route();
})(jQuery);
