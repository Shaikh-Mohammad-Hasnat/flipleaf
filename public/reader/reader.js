// Flipleaf reader. Copyright (c) 2026 Shaikh Mohammad Hasnat. MIT License: https://opensource.org/license/mit
// A PDF as an open book. Plain WebGL, no library. Every page lives inside this file, so it works offline.
//
// The paper. A turning page is a grid bent around a moving fold. Every point keeps its distance along the paper, so nothing stretches:
// a point u past the fold goes to the place a cross-section curve gives for arc length u (curve() below). The curve starts flat, bends
// smoothly and ends flat, folded right over; how long the bend is (L) grows as the page lifts and shrinks as it lands, which is what makes it
// loosen in the air. The fold follows the held point: its direction is from the pointer to the point of the paper being held, and its place is
// solved so that this point lands under the pointer. The spine edge is never allowed past the fold, so the page stays pinned there.
// So a held corner curls diagonally and a held edge rolls straight, without anyone choosing.
//
// Nothing runs while the book is at rest: frames are drawn only while something moves.
(function () {
  'use strict'
  var D = JSON.parse(document.getElementById('mag-data').textContent)
  var stage = document.querySelector('[data-stage]'), canvas = document.querySelector('[data-book-canvas]')
  var html = document.documentElement, still = false
  // The website shows a book inside its hero: no toolbar, and the book lies straight on the page behind it.
  if (location.hash === '#embed') html.classList.add('embed')
  var PAGES = D.pages.map(function (p) { return { w: p[0], h: p[1] } }), N = PAGES.length
  var BOOK = D.dir === 'rtl' ? -1 : 1 // the side of the spine that holds the pages not yet read
  var H = 1, W = (D.w || 695) / (D.h || 900)

  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v }
  var smooth = function (a, b, x) { var t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t) }
  var damp = function (dt, tau) { return 1 - Math.exp(-dt / tau) }

  // ---------------------------------------------------------------- the leaves of the book
  // Two-page view: a leaf is a sheet with two pages, as printed. One-page view (phone in portrait): every page is a leaf, its back shows the next page.
  var single = false, LEAVES = 0, KMAX = 0, k = 0, viewMode = 'double', narrow = false
  // A phone held upright is always one page: two would be too small to read. Anywhere else the reader chooses.
  function readView() {
    var r = stage.getBoundingClientRect()
    narrow = r.width < r.height && r.width < 820
    return narrow || viewMode === 'single'
  }
  function frontOf(j) { return single ? j : 2 * j }
  function backOf(j) { var b = single ? j + 1 : 2 * j + 1; return b < N ? b : -1 }
  function layout() {
    var was = pageNow()
    single = readView()
    LEAVES = single ? N : Math.ceil(N / 2)
    KMAX = single ? N - 1 : (N % 2 ? LEAVES - 1 : LEAVES)
    k = single ? was : Math.min(KMAX, Math.ceil(was / 2))
    if (!single && was === 0) k = 0
    turns.length = 0
    pending = 0
    held = null
    peeking = null
  }
  function pageNow() { return typeof k === 'number' && LEAVES ? (single ? k : Math.max(0, 2 * k - 1)) : 0 }
  // What lies flat at the moment, leaving out the leaves in the air.
  function inAir(j) { for (var i = 0; i < turns.length; i++) if (turns[i].leaf === j) return true; return false }
  function readTop() { for (var j = Math.min(k, LEAVES) - 1; j >= 0; j--) if (!inAir(j)) return j; return -1 }
  function unreadTop() { for (var j = k; j < LEAVES; j++) if (!inAir(j)) return j; return -1 }
  function visiblePages() {
    if (single) return [k]
    var out = []
    if (k > 0) { var b = backOf(k - 1); if (b >= 0) out.push(b) }
    if (k < LEAVES && frontOf(k) < N) out.push(frontOf(k))
    return out
  }

  // ---------------------------------------------------------------- the camera: the book seen from slightly above
  var EYE_D = 5.2, cam = { zoom: 1, tz: 1, px: 0, py: 0, tx: 0, ty: 0, cx: 0, tilt: 0, f: 1, vw: 1, vh: 1, dpr: 1 }
  var MARGIN_PX = 26
  function centreTarget() {
    if (single) return -BOOK * W / 2
    if (k === 0) return -BOOK * W / 2
    if (k >= LEAVES) return BOOK * W / 2
    return 0
  }
  function fit() {
    var r = stage.getBoundingClientRect()
    cam.vw = Math.max(1, r.width); cam.vh = Math.max(1, r.height)
    // the canvas has every pixel the screen has: a canvas scaled up by the browser is what makes small print soft on a phone
    cam.dpr = Math.min(window.devicePixelRatio || 1, 3, Math.sqrt(5e6 / (cam.vw * cam.vh)))
    var tight = single && narrow, mx = tight ? 6 : MARGIN_PX, my = tight ? 8 : MARGIN_PX
    var halfW = single ? W / 2 : W + 0.03, halfH = H / 2 + 0.02
    // the height the page has on screen at the plane of the book, in world units per half view
    cam.f = EYE_D * Math.min((cam.vw / 2 - mx) / (halfW * (cam.vh / 2)), (cam.vh / 2 - my) / (halfH * (cam.vh / 2)))
    cam.tilt = html.classList.contains('mg-flat') || single ? 0 : 0.22
  }
  function clampPan() {
    var ay = EYE_D / (cam.f * cam.tz), ax = ay * (cam.vw / cam.vh)
    var bookW = single ? W / 2 : (k === 0 || k >= LEAVES ? W / 2 : W)
    var mx = Math.max(0, bookW + 0.02 - ax), my = Math.max(0, H / 2 + 0.02 - ay)
    cam.tx = clamp(cam.tx, -mx, mx); cam.ty = clamp(cam.ty, -my, my)
  }
  // The three axes of the camera, from the tilt.
  function axes() {
    var ey = -cam.tilt, ez = EYE_D, l = Math.hypot(ey, ez)
    var zy = ey / l, zz = ez / l
    return { yy: zz, yz: -zy, zy: zy, zz: zz, ex: cam.px, ey: cam.py + ey, ez: ez }
  }
  function mvp() {
    var a = axes(), f = cam.f * cam.zoom, asp = cam.vw / cam.vh
    var nr = 2.6, fr = 8
    var v = [1, 0, 0, 0, 0, a.yy, a.zy, 0, 0, a.yz, a.zz, 0, -a.ex, -(a.yy * a.ey + a.yz * a.ez), -(a.zy * a.ey + a.zz * a.ez), 1]
    var p = [f / asp, 0, 0, 0, 0, f, 0, 0, 0, 0, (fr + nr) / (nr - fr), -1, 0, 0, (2 * fr * nr) / (nr - fr), 0]
    var m = new Float32Array(16)
    for (var c = 0; c < 4; c++) for (var r = 0; r < 4; r++) { var s = 0; for (var i = 0; i < 4; i++) s += p[i * 4 + r] * v[c * 4 + i]; m[c * 4 + r] = s }
    return m
  }
  // A place on the screen to a place on the table (z = 0).
  function toTable(sx, sy) {
    var a = axes(), f = cam.f * cam.zoom, asp = cam.vw / cam.vh
    var nx = (sx / cam.vw) * 2 - 1, ny = 1 - (sy / cam.vh) * 2
    var dx = nx * asp / f, cy = ny / f
    var ry = cy * a.yy - a.zy, rz = cy * a.yz - a.zz
    var t = -a.ez / rz
    return { x: a.ex + dx * t, y: a.ey + ry * t }
  }

  // ---------------------------------------------------------------- the paper
  var CURVE_N = 48, LIFT = 0.66
  // The cross-section for a bend of length L: for arc length i/N*L, how far along the fold's direction, how high, and at what angle.
  function curve(t, L) {
    var A = t.A, Z = t.Z, T = t.T, d = L / CURVE_N, a = 0, z = 0
    A[0] = 0; Z[0] = 0; T[0] = 0
    for (var i = 1; i <= CURVE_N; i++) {
      var m = (i - 0.5) / CURVE_N, th = Math.PI * m * m * (3 - 2 * m)
      a += Math.cos(th) * d; z += Math.sin(th) * d
      A[i] = a; Z[i] = z
      var e = i / CURVE_N; T[i] = Math.PI * e * e * (3 - 2 * e)
    }
    t.L = L
  }
  // How far past the fold the held point must be for it to land a distance s from where it started.
  function solveU(t, s) {
    var L = t.L, A = t.A, at = L - A[CURVE_N]
    if (s >= at) return (s + L + A[CURVE_N]) / 2
    var lo = 0, hi = CURVE_N
    for (var n = 0; n < 8; n++) { var mid = (lo + hi) >> 1; if ((mid / CURVE_N) * L - A[mid] < s) lo = mid; else hi = mid }
    var h0 = (lo / CURVE_N) * L - A[lo], h1 = (hi / CURVE_N) * L - A[hi]
    return ((lo + (s - h0) / Math.max(1e-6, h1 - h0)) / CURVE_N) * L
  }
  // Where a point u past the fold ends up.
  var out3 = { a: 0, z: 0, th: 0 }
  function along(t, u) {
    var L = t.L, A = t.A, Z = t.Z, Th = t.T
    if (u >= L) { out3.a = A[CURVE_N] - (u - L); out3.z = Z[CURVE_N]; out3.th = Math.PI; return out3 }
    var x = (u / L) * CURVE_N, i = x | 0, f = x - i
    out3.a = A[i] + (A[i + 1] - A[i]) * f; out3.z = Z[i] + (Z[i + 1] - Z[i]) * f; out3.th = Th[i] + (Th[i + 1] - Th[i]) * f
    return out3
  }
  // Pinned at the spine: the held point can never be further from either end of the spine than it was on the flat page.
  function pin(t, q) {
    for (var n = 0; n < 2; n++) for (var s = -1; s <= 1; s += 2) {
      var sy = s * H / 2, dx = q.x, dy = q.y - sy, l = Math.hypot(dx, dy), R = Math.hypot(t.gx, t.gy - sy) * 0.9995
      if (l > R) { q.x = dx * R / l; q.y = sy + dy * R / l }
    }
  }

  // A page in the air. x is measured from the spine, positive on the side where it started; side says which side that is on the screen.
  var turns = [], pending = 0, seq = 0
  function makeTurn(leaf, side, gy, corner, faceA, faceB) {
    var t = {
      leaf: leaf, side: side, faceA: faceA, faceB: faceB, corner: corner, id: ++seq,
      gx: W, gy: gy, qx: W, qy: gy, vx: 0, vy: 0, px: W, py: gy, tx: W, ty: gy,
      mode: 'held', omega: 9, nx: 1, ny: 0, f: W, zmax: 0, zHeld: 0, peek: false, goal: 'home',
      A: new Float32Array(CURVE_N + 1), Z: new Float32Array(CURVE_N + 1), T: new Float32Array(CURVE_N + 1), L: W * 0.3,
    }
    if (corner) { var a = 0.55; t.nx = Math.cos(a); t.ny = (gy > 0 ? 1 : -1) * Math.sin(a) }
    turns.push(t)
    return t
  }
  function shape(t, dt) {
    var eyeY = cam.py - cam.tilt, keep = 1 - t.zHeld / EYE_D
    // the raised paper looks a little further out than it is, so the point under the pointer is worked out where the eye sees it
    var cxx = cam.px - cam.cx
    var qx = cxx * t.side + (t.qx - cxx * t.side) * keep, qy = eyeY + (t.qy - eyeY) * keep
    var p = clamp((t.gx - qx) / (2 * t.gx), 0, 1)
    if (t.corner) qy -= (t.gy > 0 ? 1 : -1) * 0.1 * Math.sin(Math.PI * p) * H
    var q = { x: qx, y: qy }
    pin(t, q)
    var dx = t.gx - q.x, dy = t.gy - q.y
    var prior = t.corner ? 0.05 : 0.03
    var ax = dx + prior * W * (t.corner ? 0.84 : 1), ay = dy + (t.corner ? (t.gy > 0 ? 1 : -1) * prior * W * 0.54 : 0)
    var l = Math.hypot(ax, ay) || 1, wantX = ax / l, wantY = ay / l
    // the far side of the free edge comes a moment after the held point, like paper with some weight
    var lag = damp(dt, t.mode === 'held' ? 0.055 : 0.08)
    t.nx += (wantX - t.nx) * lag; t.ny += (wantY - t.ny) * lag
    var nl = Math.hypot(t.nx, t.ny) || 1; t.nx /= nl; t.ny /= nl
    if (t.nx < 0.06) { t.nx = 0.06; t.ny = (t.ny < 0 ? -1 : 1) * Math.sqrt(1 - 0.0036) }
    // loosens as it lifts, tightens as it lands
    var sn = Math.sin(Math.PI * p), speed = Math.min(1, Math.hypot(t.vx, t.vy) / (3 * W))
    var L = W * (0.28 * (1 - smooth(0, 0.35, p)) + 1.05 * Math.pow(sn, 1.2) * (1 + 0.14 * speed) + 0.02)
    var s = Math.max(0, dx * t.nx + dy * t.ny), g = t.gx * t.nx + t.gy * t.ny, least = Math.abs(t.ny) * H / 2
    curve(t, L)
    var f = g - solveU(t, s)
    // A long loose bend needs paper the spine cannot give: the bend tightens just enough for the held point to stay under the pointer.
    if (f < least) {
      var lo = 0.004 * W, hi = L
      for (var n = 0; n < 7; n++) { var mid = (lo + hi) / 2; curve(t, mid); if (g - solveU(t, s) >= least) lo = mid; else hi = mid }
      curve(t, lo)
      f = Math.max(least, g - solveU(t, s))
    }
    t.f = f
    t.p = p
    var hold = along(t, Math.max(0, t.gx * t.nx + t.gy * t.ny - f))
    t.zHeld = hold.z * LIFT
    t.zmax = Math.max(t.zHeld, t.Z[CURVE_N] * LIFT * Math.min(1, (W - f) / Math.max(0.001, t.L)))
  }

  // Each frame: a held page goes to the pointer almost at once; a released one falls as a damped spring, keeping the speed it was let go with.
  function stepTurn(t, dt) {
    if (t.mode === 'held') {
      var g = damp(dt, 0.016), ox = t.qx, oy = t.qy
      t.qx += (t.px - t.qx) * g; t.qy += (t.py - t.qy) * g
      var pq = { x: t.qx, y: t.qy }; pin(t, pq); t.qx = pq.x; t.qy = pq.y
      t.vx += ((t.qx - ox) / Math.max(dt, 0.004) - t.vx) * 0.35; t.vy += ((t.qy - oy) / Math.max(dt, 0.004) - t.vy) * 0.35
    } else {
      var h = dt / 3
      for (var i = 0; i < 3; i++) {
        t.vx += (t.omega * t.omega * (t.tx - t.qx) - 2 * t.omega * t.vx) * h
        t.vy += (t.omega * t.omega * (t.ty - t.qy) - 2 * t.omega * t.vy) * h
        t.qx += t.vx * h; t.qy += t.vy * h
      }
      var pf = { x: t.qx, y: t.qy }; pin(t, pf); t.qx = pf.x; t.qy = pf.y
      if (Math.hypot(t.tx - t.qx, t.ty - t.qy) < 0.0035 && Math.hypot(t.vx, t.vy) < 0.09) t.finish = true
    }
    shape(t, dt)
  }
  function fall(t, goal, omega) {
    t.mode = 'fall'; t.goal = goal
    t.omega = omega || 9
    t.tx = goal === 'land' ? -t.gx : t.gx; t.ty = t.gy
    var v = Math.hypot(t.vx, t.vy), most = 7 * W
    if (v > most) { t.vx *= most / v; t.vy *= most / v }
    if (still) { t.qx = t.tx; t.qy = t.ty; t.vx = t.vy = 0; t.finish = true }
    wake()
  }

  // ---------------------------------------------------------------- turning
  // Forward: the first leaf not yet read leaves its side. Back: the last leaf read returns.
  function forwardLeaf(gy, corner) { return makeTurn(k, BOOK, gy, corner, frontOf(k), backOf(k)) }
  function backLeaf(gy, corner) { return makeTurn(k - 1, -BOOK, gy, corner, backOf(k - 1), frontOf(k - 1)) }
  function settled(t) {
    var i = turns.indexOf(t)
    if (i >= 0) turns.splice(i, 1)
    if (pending > 0 && turnBy(1, true)) pending--
    else if (pending < 0 && turnBy(-1, true)) pending++
    wantPages(); say(); wake()
  }
  function turnBy(dir, queued) {
    var goingNext = dir > 0
    if (goingNext ? k >= KMAX : k <= 0) { pending = 0; return false }
    // the page just sent the other way is caught in the air and sent back
    for (var i = turns.length - 1; i >= 0; i--) {
      var c = turns[i]
      if (c.mode === 'fall' && c.isNext !== undefined && c.isNext !== goingNext && c.goal === c.commitGoal) {
        c.goal = c.commitGoal === 'land' ? 'home' : 'land'
        c.commitGoal = null; c.isNext = undefined; c.omega = 9
        c.tx = c.goal === 'land' ? -c.gx : c.gx
        k += dir; say(); wake()
        return true
      }
    }
    var flying = turns.filter(function (x) { return x.mode === 'fall' }).length
    if (flying >= 3 || turns.some(function (x) { return x.mode === 'held' && !x.peek })) { if (!queued && Math.abs(pending) < 3) pending += dir; return false }
    dropPeek()
    var y = 0.12 * (Math.random() - 0.65) * H
    var t
    if (single && !goingNext) {
      t = forwardLeaf0(k - 1, y, false)
      t.qx = -t.gx; t.px = -t.gx
      t.commitGoal = 'home'
    } else {
      t = goingNext ? forwardLeaf(y, false) : backLeaf(y, false)
      t.commitGoal = 'land'
    }
    t.isNext = goingNext
    k += dir
    fall(t, t.commitGoal, 7.6)
    if (flying) { t.vx = t.commitGoal === 'land' ? -1.6 * W : 1.6 * W }
    wantPages(); say()
    return true
  }
  function forwardLeaf0(j, gy, corner) { return makeTurn(j, BOOK, gy, corner, frontOf(j), backOf(j)) }
  function jump(to) {
    to = clamp(to, 0, KMAX)
    turns.length = 0; pending = 0
    if (to === k) return
    var dir = to > k ? 1 : -1
    k = to - dir
    wantPages()
    turnBy(dir)
    camTarget()
  }
  function camTarget() { cam.tz = 1; cam.tx = 0; cam.ty = 0 }
  function dropPeek() { for (var i = turns.length - 1; i >= 0; i--) if (turns[i].peek) turns.splice(i, 1) }

  // ---------------------------------------------------------------- the pointer
  var pts = new Map(), held = null, grabX = 0, grabY = 0, downAt = 0, moved = 0, pinch = null, panning = null, lastTap = 0, tapTimer = 0, tapTurn = null, samples = [], peeking = null, pinched = false
  function localOf(e) {
    var r = stage.getBoundingClientRect()
    return toTable(e.clientX - r.left, e.clientY - r.top)
  }
  // What a point of the book is, for grabbing: the side, how far out, and whether it is a corner.
  function hit(tb) {
    var bx = tb.x - cam.cx, by = tb.y
    if (Math.abs(by) > H / 2 + 0.02) return null
    var side = bx >= 0 ? 1 : -1, x = Math.abs(bx)
    if (x > W + 0.03) return null
    var corner = x > W * 0.7 && Math.abs(by) > H * 0.31
    return { side: side, x: x, y: by, corner: corner, near: x > W * (single ? 0 : 0.5) }
  }
  function grabbable(h, pointerType) {
    if (!h) return null
    if (single) {
      if (h.side !== BOOK) return null
      // on a phone the left of the page goes back, the rest goes on
      if (h.x < W * 0.22) return k > 0 ? 'back' : null
      return k < KMAX ? 'next' : null
    }
    if (!h.near) return null
    var free = function (j) { return !inAir(j) || (peeking && peeking.leaf === j && !peeking.ending) }
    if (h.side === BOOK) return k < KMAX && free(k) ? 'next' : null
    return k > 0 && free(k - 1) ? 'back' : null
  }
  function startHeld(h, kind, e) {
    var y = h.corner ? (h.y > 0 ? H / 2 : -H / 2) : clamp(h.y, -H * 0.44, H * 0.44)
    var t
    if (peeking && peeking.leaf === (kind === 'next' ? k : k - 1) && !peeking.ending) { t = peeking; t.peek = false; peeking = null }
    else {
      dropPeek(); peeking = null
      if (kind === 'next') t = forwardLeaf(y, h.corner)
      else if (single) { t = forwardLeaf0(k - 1, y, false); t.backFromSide = true; t.qx = -W; t.px = -W; t.nx = 1; t.ny = 0 }
      else t = backLeaf(y, h.corner)
    }
    t.kind = kind
    t.mode = 'held'
    grabX = e.clientX; grabY = e.clientY
    var tb = toTable(grabX - stage.getBoundingClientRect().left, grabY - stage.getBoundingClientRect().top)
    t.offX = t.qx - (tb.x - cam.cx) * t.side
    t.offY = t.qy - tb.y
    t.px = t.qx; t.py = t.qy
    held = t
    samples = []
    stage.style.cursor = 'grabbing'
    wake()
  }
  function dragHeld(e) {
    var t = held, tb = localOf(e), lx = (tb.x - cam.cx) * t.side, ly = tb.y
    if (t.backFromSide) {
      // coming back on a phone: the far side of the page is off the screen, so the fold, not the page's edge, goes with the finger
      t.px = clamp(2 * lx - W, -W, W); t.py = t.gy + ly * 0.12
    } else { t.px = lx + t.offX; t.py = ly + t.offY }
    var now = performance.now()
    samples.push({ t: now, x: t.px, y: t.py })
    while (samples.length > 2 && now - samples[0].t > 90) samples.shift()
    wake()
  }
  function flick() {
    if (samples.length < 2) return 0
    var a = samples[0], b = samples[samples.length - 1], dt = (b.t - a.t) / 1000
    if (performance.now() - b.t > 70 || dt <= 0) return 0
    return (b.x - a.x) / dt
  }
  // Let go: where the page is and how fast it was moving decide. A quick flick turns it from anywhere; a flick back keeps it.
  function release(asClick) {
    var t = held
    held = null
    stage.style.cursor = ''
    var v = flick(), p = (t.gx - t.qx) / (2 * t.gx)
    if (samples.length >= 2 && !still) t.vx = clamp(v, -8 * W, 8 * W)
    var across = -v
    var commit
    if (t.backFromSide) commit = asClick || v > 0.9 * W || (v > -0.9 * W && p < 0.7)
    else commit = asClick || across > 0.95 * W || (across > -0.95 * W && p > (single ? 0.16 : 0.27))
    if (t.backFromSide) {
      if (commit) { k -= 1; t.isNext = false; t.commitGoal = 'home'; fall(t, 'home', 10) }
      else fall(t, 'land', 10)
    } else if (commit) {
      k += t.kind === 'next' ? 1 : -1
      t.isNext = t.kind === 'next'; t.commitGoal = 'land'
      fall(t, 'land', asClick ? 7.6 : 9.4)
    } else fall(t, 'home', 11)
    wantPages(); say()
  }

  stage.addEventListener('pointerdown', function (e) {
    if (e.button && e.button !== 0) return
    stage.setPointerCapture && stage.setPointerCapture(e.pointerId)
    pts.set(e.pointerId, e)
    if (pts.size === 2) {
      // two fingers: zoom, and any page being held goes back
      if (held) { var h0 = held; held = null; h0.backFromSide ? fall(h0, 'land', 11) : fall(h0, 'home', 11) }
      clearTimeout(tapTimer)
      var a = Array.from(pts.values())
      pinch = { d: Math.hypot(a[0].clientX - a[1].clientX, a[0].clientY - a[1].clientY) || 1, z: cam.tz }
      pinched = true
      panning = null
      return
    }
    if (pts.size > 2) return
    downAt = performance.now(); moved = 0; grabX = e.clientX; grabY = e.clientY
    if (cam.tz > 1.03) { panning = { x: e.clientX, y: e.clientY, tx: cam.tx, ty: cam.ty }; stage.style.cursor = 'grabbing'; return }
    for (var e0 = turns.length - 1; e0 >= 0; e0--) if (turns[e0].ending) turns.splice(e0, 1)
    // catching a page still in the air
    var tb = localOf(e)
    for (var i = turns.length - 1; i >= 0; i--) {
      var c = turns[i]
      if (c.mode !== 'fall' || c.peek || c.isNext === undefined) continue
      var lx = (tb.x - cam.cx) * c.side
      if (Math.hypot(lx - c.qx, tb.y - c.qy) < W * 0.28 && c.goal === c.commitGoal) {
        k += c.isNext ? -1 : 1
        c.kind = c.isNext ? 'next' : 'back'
        c.isNext = undefined; c.commitGoal = null
        c.mode = 'held'; c.px = c.qx; c.py = c.qy; c.offX = c.qx - lx; c.offY = c.qy - tb.y
        held = c; samples = []
        stage.style.cursor = 'grabbing'
        say(); wake()
        return
      }
    }
    var h = hit(tb), kind = grabbable(h, e.pointerType)
    if (kind && turns.filter(function (x) { return !x.peek }).length < 3 && !(kind === 'next' ? inAir(k) && !(peeking && peeking.leaf === k) : inAir(k - 1) && !(peeking && peeking.leaf === k - 1))) startHeld(h, kind, e)
  })
  stage.addEventListener('pointermove', function (e) {
    if (pts.has(e.pointerId)) pts.set(e.pointerId, e)
    if (pinch && pts.size >= 2) {
      var a = Array.from(pts.values()), d = Math.hypot(a[0].clientX - a[1].clientX, a[0].clientY - a[1].clientY)
      setZoom(pinch.z * d / pinch.d, (a[0].clientX + a[1].clientX) / 2, (a[0].clientY + a[1].clientY) / 2)
      return
    }
    if (pts.has(e.pointerId)) moved = Math.max(moved, Math.hypot(e.clientX - grabX, e.clientY - grabY))
    if (panning && pts.has(e.pointerId)) {
      var u = EYE_D / (cam.f * cam.zoom) / (cam.vh / 2)
      cam.tx = panning.tx - (e.clientX - panning.x) * u; cam.ty = panning.ty + (e.clientY - panning.y) * u
      clampPan(); wake(); return
    }
    if (held && pts.has(e.pointerId)) { dragHeld(e); return }
    if (e.pointerType === 'mouse' && !pts.size) hover(e)
  })
  function up(e) {
    var had = pts.has(e.pointerId)
    pts.delete(e.pointerId)
    if (!had) return
    if (pts.size < 2) pinch = null
    // the fingers of a pinch coming off are not taps
    if (pinched) { if (!pts.size) pinched = false; panning = null; return }
    if (panning) {
      panning = null; stage.style.cursor = ''
      if (moved < 6 && performance.now() - lastTap < 320) toggleZoom(e)
      lastTap = performance.now()
      return
    }
    var quick = moved < 7 && performance.now() - downAt < 320
    if (held) {
      if (!quick || e.type === 'pointercancel') { release(false); return }
      if (e.pointerType === 'mouse') { release(true); return }
      // a finger: wait a moment, because a second tap means zoom and not turn
      tapTurn = held
      held = null
      lastTap = performance.now()
      clearTimeout(tapTimer)
      tapTimer = setTimeout(function () { held = tapTurn; tapTurn = null; samples = []; release(true) }, 240)
      return
    }
    if (!quick) return
    if (performance.now() - lastTap < 320) {
      lastTap = 0
      clearTimeout(tapTimer)
      if (tapTurn) { var back = tapTurn; tapTurn = null; back.backFromSide ? fall(back, 'land', 12) : fall(back, 'home', 12) }
      toggleZoom(e)
    } else lastTap = performance.now()
  }
  stage.addEventListener('pointerup', up)
  stage.addEventListener('pointercancel', up)
  stage.addEventListener('pointerleave', function () { if (!pts.size) endPeek() })
  stage.addEventListener('dblclick', function (e) { e.preventDefault() })
  // The soft invitation: near a corner the page lifts a little, with its shadow, and a real drag starts from there.
  function hover(e) {
    if (cam.tz > 1.03 || held) return
    var h = hit(localOf(e)), kind = grabbable(h)
    stage.style.cursor = kind ? 'grab' : ''
    var want = kind && h.corner
    if (!want) { endPeek(); return }
    var leaf = kind === 'next' ? k : k - 1, y = h.y > 0 ? H / 2 : -H / 2
    if (peeking && peeking.leaf === leaf && peeking.gy === y && !peeking.ending) return
    endPeek()
    if (inAir(leaf) || turns.length >= 3) return
    var t = kind === 'next' ? forwardLeaf(y, true) : backLeaf(y, true)
    t.peek = true
    t.mode = 'held'; t.kind = kind
    t.px = W - W * 0.1; t.py = y - (y > 0 ? 1 : -1) * W * 0.06
    peeking = t
    wake()
  }
  function endPeek() {
    if (!peeking) return
    var t = peeking
    peeking = null
    t.ending = true
    fall(t, 'home', 14)
  }

  // ---------------------------------------------------------------- zoom
  function setZoom(z, sx, sy) {
    z = clamp(z, 1, 4)
    var r = stage.getBoundingClientRect()
    if (sx !== undefined) {
      var before = toTable(sx - r.left, sy - r.top), oz = cam.zoom, opx = cam.px, opy = cam.py
      cam.zoom = z
      var after = toTable(sx - r.left, sy - r.top)
      cam.zoom = oz
      cam.tx = opx + (before.x - after.x); cam.ty = opy + (before.y - after.y)
    }
    cam.tz = z
    if (z <= 1.001) { cam.tx = 0; cam.ty = 0 }
    clampPan(); say(); wake(); clearTimeout(zoomTimer); zoomTimer = setTimeout(wantPages, 220)
  }
  var zoomTimer = 0
  function toggleZoom(e) { if (cam.tz > 1.03) setZoom(1); else setZoom(2.4, e.clientX, e.clientY) }
  stage.addEventListener('wheel', function (e) {
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(cam.tz * Math.exp(-e.deltaY * 0.004), e.clientX, e.clientY); return }
    if (cam.tz > 1.03) { e.preventDefault(); var u = EYE_D / (cam.f * cam.zoom) / (cam.vh / 2); cam.tx += e.deltaX * u; cam.ty -= e.deltaY * u; clampPan(); wake() }
  }, { passive: false })

  // ---------------------------------------------------------------- pictures: near pages only, small first, sharper on zoom, freed when far
  var cache = new Map(), queue = [], loading = 0, renderer = null
  var SOURCES = [200, 1600], uploads = []
  // A page is base64 in its own script tag and is only decoded when it is about to be seen.
  function pageBlob(i, src) {
    return new Promise(function (done) {
      var el = document.getElementById('p' + i + '-' + src), s = atob(el.textContent), b = new Uint8Array(s.length)
      for (var n = 0; n < s.length; n++) b[n] = s.charCodeAt(n)
      done(new Blob([b], { type: el.getAttribute('data-type') }))
    })
  }
  function pagePx() {
    var r = stage.getBoundingClientRect()
    var wpx = (W * cam.f * cam.tz / EYE_D) * (r.height / 2) * cam.dpr
    return Math.max(120, wpx)
  }
  function wantPages() {
    if (!renderer) return
    var near = new Map(), need = pagePx() * 1.3
    var spreads = 2
    for (var d = -spreads; d <= spreads; d++) {
      var j = k + d
      var list = single ? [j] : [frontOf(j), 2 * j - 1]
      list.forEach(function (i) { if (i >= 0 && i < N) near.set(i, Math.abs(d)) })
    }
    turns.forEach(function (t) { [t.faceA, t.faceB].forEach(function (i) { if (i >= 0 && !near.has(i)) near.set(i, 0) }) })
    var vis = visiblePages()
    cache.forEach(function (c, i) { if (!near.has(i)) { renderer.free(c); cache.delete(i) } })
    queue.length = 0
    near.forEach(function (dist, i) {
      var seen = vis.indexOf(i) >= 0
      // the pages on show and the ones a turn will reveal are at full sharpness, so nothing goes soft when it lands
      queue.push({ i: i, want: seen || dist <= 1 ? need : SOURCES[0], dist: seen ? -1 : dist })
    })
    queue.sort(function (a, b) { return a.dist - b.dist })
    pump()
  }
  function sourceFor(want) { for (var i = 0; i < SOURCES.length; i++) if (SOURCES[i] >= want) return SOURCES[i]; return SOURCES[SOURCES.length - 1] }
  function pump() {
    while (loading < 3 && queue.length) {
      var q = queue.shift(), c = cache.get(q.i)
      if (!c) { c = { handle: null, width: 0, have: 0, reqSrc: 0, reqW: 0 }; cache.set(q.i, c) }
      var src = sourceFor(q.want)
      // the small picture comes first, so a page is never long blank
      if (!c.reqSrc && src > SOURCES[0]) { loadInto(q.i, c, SOURCES[0]); queue.unshift(q); continue }
      if (c.reqSrc >= src) continue
      loadInto(q.i, c, src)
    }
  }
  function loadInto(i, c, src) {
    loading++
    c.reqSrc = src
    // WebGL 2 keeps the whole picture with its smaller copies; otherwise the picture is made the size it will be seen at
    var p = PAGES[i], width = renderer.native ? 0 : Math.round(Math.min(src, pagePx())), height = width ? Math.round(width * p.h / p.w) : 0
    pageBlob(i, src)
      .then(function (b) { return (width ? createImageBitmap(b, { resizeWidth: width, resizeHeight: height, resizeQuality: 'high' }) : Promise.reject()).catch(function () { return createImageBitmap(b) }) })
      .then(function (bm) { uploads.push({ i: i, c: c, src: src, bm: bm }); wake() })
      .catch(function () { if (c.reqSrc === src) c.reqSrc = 0 })
      .then(function () { loading--; pump() })
  }

  // ---------------------------------------------------------------- WebGL
  var VS_PAGE = 'attribute vec3 aPos;attribute vec3 aNor;attribute vec2 aFlat;uniform mat4 uM;varying vec3 vN;varying vec2 vF;void main(){vN=aNor;vF=aFlat;gl_Position=uM*vec4(aPos,1.0);}'
  // highp: on a phone mediump keeps only about a thousand steps across a page, too few to tell 1600 pixels apart, and small print goes soft
  var FS_PAGE = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH\nprecision highp float;\n#else\nprecision mediump float;\n#endif\n',
    'uniform sampler2D uA,uB;uniform vec2 uSa,uSb;uniform float uSide,uFlip,uWide,uAlpha;uniform vec3 uHasPic;',
    'varying vec3 vN;varying vec2 vF;',
    'const vec3 L=vec3(-0.27,0.36,0.893);const vec3 HV=vec3(-0.142,0.189,0.971);',
    'vec3 pic(sampler2D t,vec2 uv,vec2 s,float has){vec2 c=(uv-0.5)*s+0.5;vec3 paper=vec3(0.972,0.957,0.93);',
    ' if(has<0.5||c.x<0.0||c.x>1.0||c.y<0.0||c.y>1.0)return paper;return texture2D(t,c,-0.5).rgb;}',
    'void main(){',
    ' bool front=gl_FrontFacing?(uFlip<0.5):(uFlip>0.5);',
    ' vec2 ua=vec2(uSide>0.0?vF.x:1.0-vF.x,1.0-vF.y);vec2 ub=vec2(uSide>0.0?1.0-vF.x:vF.x,1.0-vF.y);',
    ' vec3 col=front?pic(uA,ua,uSa,uHasPic.x):pic(uB,ub,uSb,uHasPic.y);',
    ' vec3 N=normalize(vN);if(!front)N=-N;',
    ' float l=dot(N,L);float s=1.0+0.62*(l-0.893);s=clamp(s,0.52,1.1);',
    ' float h=max(dot(N,HV),0.0);float sp=max(pow(h,46.0)-0.253,0.0);',
    ' float bent=1.0-N.z;',
    ' float dx=vF.x*uWide;float gut=0.26*exp(-dx/0.011)+0.15*exp(-dx/0.085);float lift=0.018*exp(-pow((dx-0.13)/0.06,2.0));',
    ' float outer=smoothstep(0.984,1.0,vF.x)*0.05;',
    ' col*=s*(1.0-gut-outer)+lift;',
    ' col+=vec3(0.16,0.15,0.13)*sp*smoothstep(0.0,0.08,bent);',
    ' col*=vec3(1.0,0.996,0.986);',
    ' gl_FragColor=vec4(col*uAlpha,uAlpha);}',
  ].join('')
  var VS_FX = 'attribute vec2 aP;uniform mat4 uM;uniform float uZ;varying vec2 vP;void main(){vP=aP;gl_Position=uM*vec4(aP,uZ,1.0);}'
  var FS_FX = [
    'precision mediump float;',
    'uniform float uKind,uSoft,uAmt;uniform vec4 uR;uniform vec3 uE[8];varying vec2 vP;',
    'float box(vec2 p,vec2 c,vec2 h,float r){vec2 d=abs(p-c)-h+r;return length(max(d,0.0))+min(max(d.x,d.y),0.0)-r;}',
    'void main(){',
    ' if(uKind<0.5){vec2 c=(uR.xy+uR.zw)*0.5;vec2 h=(uR.zw-uR.xy)*0.5;',
    '  float wide=box(vP,c+vec2(0.012,-0.03),h,0.012);float tight=box(vP,c+vec2(0.002,-0.006),h,0.006);',
    '  float a=0.36*(1.0-smoothstep(-0.06,0.1,wide))+0.3*(1.0-smoothstep(-0.006,0.016,tight));',
    '  gl_FragColor=vec4(0.0,0.0,0.0,a*0.82);return;}',
    ' if(uKind<1.5){float t=(vP.x-uR.x)/(uR.z-uR.x);float u=(vP.y-uR.y)/(uR.w-uR.y);float w=uSoft>0.5?u:t;',
    '  float line=0.5+0.5*sin(w*uAmt*6.2832);float shade=mix(0.8,0.97,line);',
    '  vec3 c=vec3(0.955,0.94,0.91)*shade*(uSoft>0.5?0.86:1.0);gl_FragColor=vec4(c,1.0);return;}',
    ' float d=-1000.0;for(int i=0;i<8;i++){d=max(d,uE[i].x*vP.x+uE[i].y*vP.y-uE[i].z);}',
    ' float s=1.0-smoothstep(-uSoft*0.5,uSoft,d);gl_FragColor=vec4(0.0,0.0,0.0,uAmt*s);',
    '}',
  ].join('')

  function WebGLBook() {
    var opts = { alpha: true, antialias: true, depth: true, premultipliedAlpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: false }
    var gl2 = canvas.getContext('webgl2', opts), gl = gl2 || canvas.getContext('webgl', opts)
    if (!gl) return null
    var G = {}, self = this
    this.native = !!gl2
    var aniso = gl.getExtension('EXT_texture_filter_anisotropic'), anisoMost = aniso ? Math.min(8, gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT)) : 0
    function prog(vs, fs, attrs) {
      var mk = function (type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s }
      var p = gl.createProgram()
      gl.attachShader(p, mk(gl.VERTEX_SHADER, vs)); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, fs))
      attrs.forEach(function (a, i) { gl.bindAttribLocation(p, i, a) })
      gl.linkProgram(p)
      return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null
    }
    function u(p, list) { var o = {}; list.forEach(function (n) { o[n] = gl.getUniformLocation(p, n) }); return o }
    var phone = Math.min(screen.width, screen.height) < 700
    var NX = phone ? 28 : 44, NY = phone ? 20 : 30
    function init() {
      G.page = prog(VS_PAGE, FS_PAGE, ['aPos', 'aNor', 'aFlat'])
      G.fx = prog(VS_FX, FS_FX, ['aP'])
      if (!G.page || !G.fx) return false
      G.up = u(G.page, ['uM', 'uA', 'uB', 'uSa', 'uSb', 'uSide', 'uFlip', 'uWide', 'uAlpha', 'uHasPic'])
      G.uf = u(G.fx, ['uM', 'uZ', 'uKind', 'uSoft', 'uAmt', 'uR', 'uE'])
      // the grid of a turning page: its place on the flat page never changes, its place in the air is rewritten each frame
      var flat = new Float32Array((NX + 1) * (NY + 1) * 2), idx = new Uint16Array(NX * NY * 6), n = 0, m = 0
      for (var j = 0; j <= NY; j++) for (var i = 0; i <= NX; i++) { flat[n++] = i / NX; flat[n++] = j / NY }
      for (var y = 0; y < NY; y++) for (var x = 0; x < NX; x++) {
        var a = y * (NX + 1) + x, b = a + 1, c = a + NX + 1, d = c + 1
        idx[m++] = a; idx[m++] = b; idx[m++] = d; idx[m++] = a; idx[m++] = d; idx[m++] = c
      }
      G.flat = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, G.flat); gl.bufferData(gl.ARRAY_BUFFER, flat, gl.STATIC_DRAW)
      G.idx = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, G.idx); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW)
      G.count = idx.length
      G.verts = new Float32Array((NX + 1) * (NY + 1) * 6)
      G.mesh = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, G.mesh); gl.bufferData(gl.ARRAY_BUFFER, G.verts.byteLength, gl.DYNAMIC_DRAW)
      // a flat page and an effect rectangle
      G.quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, G.quad); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(32), gl.DYNAMIC_DRAW)
      G.rect = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, G.rect); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(8), gl.DYNAMIC_DRAW)
      G.none = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, G.none); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([248, 244, 237, 255]))
      gl.clearColor(0, 0, 0, 0); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); gl.depthFunc(gl.LEQUAL)
      return true
    }
    if (!init()) return null
    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); G.lost = true; cache.forEach(function (c) { c.handle = null; c.have = 0; c.reqSrc = 0 }) })
    canvas.addEventListener('webglcontextrestored', function () { G.lost = false; init(); wantPages(); wake() })

    this.size = function () {
      var w = Math.round(cam.vw * cam.dpr), h = Math.round(cam.vh * cam.dpr)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      gl.viewport(0, 0, w, h)
    }
    this.set = function (c, bm) {
      if (G.lost) { bm.close(); return }
      if (!c.handle) c.handle = gl.createTexture()
      gl.bindTexture(gl.TEXTURE_2D, c.handle)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, bm)
      if (gl2) gl.generateMipmap(gl.TEXTURE_2D)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl2 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      if (gl2 && aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, anisoMost)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      bm.close()
    }
    this.free = function (c) { if (c.handle) gl.deleteTexture(c.handle); c.handle = null }

    // How a page's own proportions fit the book's: a page of another shape sits in the middle on plain paper.
    function fitOf(i) {
      if (i < 0) return [1, 1]
      var p = PAGES[i], r = (p.w / p.h) / (W / H)
      return r > 1 ? [1, r] : [1 / r, 1]
    }
    function bindFaces(a, b, side, flip) {
      var ca = a >= 0 ? cache.get(a) : null, cb = b >= 0 ? cache.get(b) : null
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, ca && ca.handle || G.none)
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, cb && cb.handle || G.none)
      gl.uniform1i(G.up.uA, 0); gl.uniform1i(G.up.uB, 1)
      var fa = fitOf(a), fb = fitOf(b)
      gl.uniform2f(G.up.uSa, fa[0], fa[1]); gl.uniform2f(G.up.uSb, fb[0], fb[1])
      gl.uniform1f(G.up.uSide, side); gl.uniform1f(G.up.uFlip, flip)
      gl.uniform1f(G.up.uWide, W)
      gl.uniform3f(G.up.uHasPic, ca && ca.handle ? 1 : 0, cb && cb.handle ? 1 : 0, 0)
    }
    function flatPage(i, side, cx) {
      if (i < 0) return
      var x0 = cx, x1 = cx + side * W, y0 = -H / 2, y1 = H / 2
      // spine bottom, outer bottom, outer top, spine top: pos, normal, flat
      var v = new Float32Array([x0, y0, 0, 0, 0, 1, 0, 0, x1, y0, 0, 0, 0, 1, 1, 0, x1, y1, 0, 0, 0, 1, 1, 1, x0, y1, 0, 0, 0, 1, 0, 1])
      gl.bindBuffer(gl.ARRAY_BUFFER, G.quad); gl.bufferSubData(gl.ARRAY_BUFFER, 0, v)
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 32, 0); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 32, 12); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 32, 24)
      bindFaces(i, -1, side, side > 0 ? 0 : 1)
      gl.drawArrays(gl.TRIANGLE_FAN, 0, 4)
    }
    function bendMesh(t, zOff, cx) {
      var v = G.verts, n = 0, nx = t.nx, ny = t.ny, f = t.f, side = t.side, Z = LIFT
      for (var j = 0; j <= NY; j++) {
        var y = (j / NY - 0.5) * H
        for (var i = 0; i <= NX; i++) {
          var x = (i / NX) * W, d = x * nx + y * ny - f, px = x, py = y, pz = 0, ax = 0, ay = 0, az = 1
          if (d > 0) {
            var o = along(t, d), m = o.a - d, sn = Math.sin(o.th), cs = Math.cos(o.th)
            px = x + nx * m; py = y + ny * m; pz = o.z * Z
            ax = -sn * nx; ay = -sn * ny; az = cs
          }
          v[n++] = cx + side * px; v[n++] = py; v[n++] = pz + zOff
          v[n++] = side * ax; v[n++] = ay; v[n++] = az
        }
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, G.mesh); gl.bufferSubData(gl.ARRAY_BUFFER, 0, v)
    }
    // The shadow of the raised part: its outline on the table, moved away from the light as it rises, as up to 8 straight edges.
    function outline(t, cx) {
      var pts = [], nx = t.nx, ny = t.ny, f = t.f, side = t.side
      function add(x, y) {
        var d = x * nx + y * ny - f, px = x, py = y, pz = 0
        if (d < -1e-5) return
        if (d > 0) { var o = along(t, d), m = o.a - d; px = x + nx * m; py = y + ny * m; pz = o.z * LIFT }
        pts.push([cx + side * px + 0.16 * pz, py - 0.22 * pz])
      }
      var steps = 8
      for (var i = 0; i <= steps; i++) {
        var a = i / steps
        add(W * a, -H / 2); add(W * a, H / 2); add(W, (a - 0.5) * H)
        // along the fold itself the page is still on the table
        if (Math.abs(ny) < 0.999) { var yy = (a - 0.5) * H, xx = (f - yy * ny) / nx; if (xx >= 0 && xx <= W) add(xx, yy) }
      }
      pts.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1] })
      var cross = function (o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]) }
      var lo = [], hi = []
      pts.forEach(function (p) { while (lo.length > 1 && cross(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p) })
      for (var q = pts.length - 1; q >= 0; q--) { var p = pts[q]; while (hi.length > 1 && cross(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p) }
      var hull = lo.slice(0, -1).concat(hi.slice(0, -1))
      while (hull.length > 8) {
        var best = 0, least = 1e9
        for (var e = 0; e < hull.length; e++) {
          var A = hull[(e + hull.length - 1) % hull.length], B = hull[e], C = hull[(e + 1) % hull.length], ar = Math.abs(cross(A, B, C))
          if (ar < least) { least = ar; best = e }
        }
        hull.splice(best, 1)
      }
      return hull
    }
    function shadowOf(t, cx) {
      if (t.zmax < 0.002 && t.f > W - 0.002) return
      var hull = outline(t, cx)
      if (hull.length < 3) return
      var e = new Float32Array(24)
      for (var i = 0; i < 8; i++) {
        if (i < hull.length) {
          var a = hull[i], b = hull[(i + 1) % hull.length], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1
          // the hull runs anticlockwise, so the outside is on the right of each edge
          var ex = dy / l, ey = -dx / l
          e[i * 3] = ex; e[i * 3 + 1] = ey; e[i * 3 + 2] = ex * a[0] + ey * a[1]
        } else { e[i * 3] = 0; e[i * 3 + 1] = 0; e[i * 3 + 2] = 1000 }
      }
      gl.uniform3fv(G.uf.uE, e)
      var lift = clamp(t.zmax / 0.35, 0, 1)
      gl.uniform1f(G.uf.uKind, 2); gl.uniform1f(G.uf.uSoft, 0.05 + 0.2 * lift)
      gl.uniform1f(G.uf.uAmt, (0.38 - 0.1 * lift) * leavingAlpha(t))
      rect(-3, -2, 3, 2, 0.0024)
    }
    function rect(x0, y0, x1, y1, z) {
      gl.bindBuffer(gl.ARRAY_BUFFER, G.rect); gl.bufferSubData(gl.ARRAY_BUFFER, 0, new Float32Array([x0, y0, x1, y0, x1, y1, x0, y1]))
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
      gl.uniform1f(G.uf.uZ, z || 0)
      gl.drawArrays(gl.TRIANGLE_FAN, 0, 4)
    }
    function stack(x0, x1, leaves, cx) {
      if (leaves <= 0) return
      gl.uniform4f(G.uf.uR, cx + x0, -H / 2, cx + x1, H / 2)
      gl.uniform1f(G.uf.uKind, 1); gl.uniform1f(G.uf.uSoft, 0); gl.uniform1f(G.uf.uAmt, Math.max(2, leaves * 0.6))
      rect(cx + Math.min(x0, x1), -H / 2, cx + Math.max(x0, x1), H / 2, -0.0015)
    }
    function under(x0, x1, thick, cx) {
      if (thick <= 0) return
      gl.uniform4f(G.uf.uR, cx + x0, -H / 2 - thick, cx + x1, -H / 2)
      gl.uniform1f(G.uf.uKind, 1); gl.uniform1f(G.uf.uSoft, 1); gl.uniform1f(G.uf.uAmt, 3)
      rect(cx + Math.min(x0, x1), -H / 2 - thick, cx + Math.max(x0, x1), -H / 2, -0.0015)
    }

    this.draw = function () {
      if (G.lost) return
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
      var M = mvp(), cx = cam.cx, rt = readTop(), ut = unreadTop()
      var readN = 0, unreadN = 0
      for (var j = 0; j < LEAVES; j++) { if (inAir(j)) continue; if (j < k) readN++; else unreadN++ }
      var sr = readN ? Math.min(0.03, 0.005 + readN * 0.00062) : 0, su = unreadN ? Math.min(0.03, 0.005 + unreadN * 0.00062) : 0
      var hasRead = !single && rt >= 0 && backOf(rt) >= 0, hasUnread = ut >= 0
      // the shadow of the book on the table
      gl.useProgram(G.fx)
      gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2)
      gl.enableVertexAttribArray(0)
      gl.uniformMatrix4fv(G.uf.uM, false, M)
      gl.disable(gl.DEPTH_TEST)
      var left = single ? 0 : hasRead ? W + sr : 0, right = hasUnread ? W + su : 0
      var xa = BOOK > 0 ? -left : -right, xb = BOOK > 0 ? right : left
      if (xb - xa > 0.01) {
        gl.uniform4f(G.uf.uR, cx + xa, -H / 2 - 0.004, cx + xb, H / 2)
        gl.uniform1f(G.uf.uKind, 0)
        rect(cx + xa - 0.3, -H / 2 - 0.4, cx + xb + 0.3, H / 2 + 0.3, -0.002)
      }
      // the page edges at the outer sides, and a sliver below
      if (!tightView()) {
        if (hasRead) { stack(-BOOK * W, -BOOK * (W + sr), readN, cx); under(-BOOK * W - BOOK * sr, 0, Math.min(0.009, sr * 0.45), cx) }
        if (hasUnread) { stack(BOOK * W, BOOK * (W + su), unreadN, cx); under(0, BOOK * (W + su), Math.min(0.009, su * 0.45), cx) }
      }
      // the pages lying flat
      gl.enable(gl.DEPTH_TEST); gl.depthMask(true)
      gl.useProgram(G.page)
      gl.uniformMatrix4fv(G.up.uM, false, M)
      gl.enableVertexAttribArray(0); gl.enableVertexAttribArray(1); gl.enableVertexAttribArray(2)
      gl.uniform1f(G.up.uAlpha, 1)
      if (hasRead) flatPage(backOf(rt), -BOOK, cx)
      if (hasUnread) flatPage(frontOf(ut), BOOK, cx)
      // the pages in the air
      for (var i = 0; i < turns.length; i++) {
        var t = turns[i]
        gl.uniform1f(G.up.uAlpha, leavingAlpha(t))
        bendMesh(t, 0.0003 * (i + 1), cx)
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 24, 0); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 24, 12)
        gl.bindBuffer(gl.ARRAY_BUFFER, G.flat); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 0, 0)
        bindFaces(t.faceA, t.faceB, t.side, t.side > 0 ? 0 : 1)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, G.idx)
        gl.drawElements(gl.TRIANGLES, G.count, gl.UNSIGNED_SHORT, 0)
      }
      // their shadows, on whatever lies flat under them, never on their own raised part
      if (turns.length) {
        gl.useProgram(G.fx)
        gl.disableVertexAttribArray(1); gl.disableVertexAttribArray(2)
        gl.uniformMatrix4fv(G.uf.uM, false, M)
        gl.depthMask(false)
        for (var s = 0; s < turns.length; s++) shadowOf(turns[s], cx)
        gl.depthMask(true)
      }
    }
  }

  // ---------------------------------------------------------------- the plain version: no WebGL, or a weak device
  // A straight fold on a 2D canvas, using the same held point and the same fall, so the page still follows the finger.
  function FlatBook() {
    var g = canvas.getContext('2d')
    if (!g) return null
    var scale = 1, ox = 0, oy = 0
    this.size = function () {
      var w = Math.round(cam.vw * cam.dpr), h = Math.round(cam.vh * cam.dpr)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
    }
    this.set = function (c, bm) { if (c.handle) c.handle.close(); c.handle = bm }
    this.free = function (c) { if (c.handle) c.handle.close(); c.handle = null }
    function place() {
      var f = cam.f * cam.zoom / EYE_D
      scale = f * (cam.vh / 2) * cam.dpr
      ox = cam.vw * cam.dpr / 2 - cam.px * scale; oy = cam.vh * cam.dpr / 2 + cam.py * scale
    }
    function pagePath(side, cx) { g.rect(cx * scale + ox + Math.min(0, side * W) * scale, oy - (H / 2) * scale, W * scale, H * scale) }
    function drawPage(i, side, cx) {
      if (i < 0) return
      var x = cx * scale + ox + Math.min(0, side * W) * scale, y = oy - (H / 2) * scale, w = W * scale, h = H * scale
      g.fillStyle = '#f8f4ed'; g.fillRect(x, y, w, h)
      var c = cache.get(i)
      if (c && c.handle) {
        var p = PAGES[i], r = (p.w / p.h) / (W / H), dw = r > 1 ? w : w * r, dh = r > 1 ? h / r : h
        g.drawImage(c.handle, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh)
      }
      var gut = g.createLinearGradient(cx * scale + ox, 0, cx * scale + ox + side * 0.1 * scale, 0)
      gut.addColorStop(0, 'rgba(50,40,28,.34)'); gut.addColorStop(1, 'rgba(50,40,28,0)')
      g.fillStyle = gut; g.fillRect(x, y, w, h)
    }
    function turnFlat(t, cx) {
      // the plain fold: the perpendicular bisector of the held point and where it is now
      var dx = t.gx - t.qx, dy = t.gy - t.qy, l = Math.hypot(dx, dy)
      if (l < 0.002) { drawPage(t.faceA, t.side, cx); return }
      var nx = dx / l, ny = dy / l, f = ((t.gx + t.qx) * nx + (t.gy + t.qy) * ny) / 2
      var to = function (x, y) { return [(cx + t.side * x) * scale + ox, oy - y * scale] }
      // the page cut by the fold
      var corners = [[0, -H / 2], [W, -H / 2], [W, H / 2], [0, H / 2]], keep = [], over = []
      for (var i = 0; i < 4; i++) {
        var a = corners[i], b = corners[(i + 1) % 4], da = a[0] * nx + a[1] * ny - f, db = b[0] * nx + b[1] * ny - f
        if (da <= 0) keep.push(a); else over.push(a)
        if ((da < 0 && db > 0) || (da > 0 && db < 0)) { var m = da / (da - db), q = [a[0] + (b[0] - a[0]) * m, a[1] + (b[1] - a[1]) * m]; keep.push(q); over.push(q) }
      }
      var trace = function (list) { g.beginPath(); list.forEach(function (p, n) { var s = to(p[0], p[1]); if (n) g.lineTo(s[0], s[1]); else g.moveTo(s[0], s[1]) }); g.closePath() }
      if (keep.length > 2) { g.save(); trace(keep); g.clip(); drawPage(t.faceA, t.side, cx); g.restore() }
      if (over.length > 2) {
        var mirrored = over.map(function (p) { var d = p[0] * nx + p[1] * ny - f; return [p[0] - 2 * d * nx, p[1] - 2 * d * ny] })
        // a soft shadow beside the raised part
        g.save(); g.shadowColor = 'rgba(30,24,14,.45)'; g.shadowBlur = 26 * cam.dpr; g.fillStyle = '#efe9dc'; trace(mirrored); g.fill(); g.restore()
        // the back of the sheet: its picture, reflected across the fold from where it will lie when landed
        g.save(); trace(mirrored); g.clip()
        var s = t.side, r00 = 1 - 2 * nx * nx, r01 = -2 * nx * ny, r11 = 1 - 2 * ny * ny
        g.setTransform(-r00, s * r01, -s * r01, r11, (cx + s * 2 * f * nx) * scale + ox, oy - 2 * f * ny * scale)
        var c = t.faceB >= 0 ? cache.get(t.faceB) : null
        g.fillStyle = '#f8f4ed'
        var lx = (s > 0 ? -W : 0) * scale, ly = -(H / 2) * scale
        g.fillRect(lx, ly, W * scale, H * scale)
        if (c && c.handle) g.drawImage(c.handle, lx, ly, W * scale, H * scale)
        g.restore()
        g.save(); trace(mirrored); g.clip()
        var fp = to(f * nx, f * ny), fq = to((f - 0.16) * nx, (f - 0.16) * ny), sh = g.createLinearGradient(fp[0], fp[1], fq[0], fq[1])
        sh.addColorStop(0, 'rgba(40,30,18,.32)'); sh.addColorStop(1, 'rgba(255,250,240,.05)')
        g.fillStyle = sh; g.fillRect(0, 0, canvas.width, canvas.height); g.restore()
      }
    }
    this.draw = function () {
      place()
      g.clearRect(0, 0, canvas.width, canvas.height)
      var cx = cam.cx, rt = readTop(), ut = unreadTop()
      g.save(); g.shadowColor = 'rgba(40,30,18,.42)'; g.shadowBlur = 30 * cam.dpr; g.shadowOffsetY = 12 * cam.dpr; g.fillStyle = '#f8f4ed'
      if (!single && rt >= 0 && backOf(rt) >= 0) { g.beginPath(); pagePath(-BOOK, cx); g.fill() }
      if (ut >= 0) { g.beginPath(); pagePath(BOOK, cx); g.fill() }
      g.restore()
      if (!single && rt >= 0) drawPage(backOf(rt), -BOOK, cx)
      if (ut >= 0) drawPage(frontOf(ut), BOOK, cx)
      turns.forEach(function (t) { g.globalAlpha = leavingAlpha(t); turnFlat(t, cx); g.globalAlpha = 1 })
    }
  }

  // One page on a wide screen: a turned page lands beside the book in plain sight and nothing stays there, so it fades as it lands.
  // On a phone the screen's edge hides it instead.
  function tightView() { return single && narrow }
  function leavingAlpha(t) { return single && !narrow ? 1 - smooth(0.62, 1, t.p || 0) : 1 }

  // ---------------------------------------------------------------- the frame
  var raf = 0, lastT = 0, needDraw = true
  function wake() { needDraw = true; if (!raf) { lastT = 0; raf = requestAnimationFrame(frame) } }
  function frame(now) {
    raf = 0
    var dt = lastT ? Math.min(0.05, (now - lastT) / 1000) : 1 / 60
    lastT = now
    var busy = false
    // the camera eases; the centre of the book glides when it opens and closes
    var ct = centreTarget()
    cam.cx += (ct - cam.cx) * (still ? 1 : damp(dt, 0.15))
    if (Math.abs(ct - cam.cx) > 0.0004) busy = true; else cam.cx = ct
    var cg = still ? 1 : damp(dt, 0.07)
    cam.zoom += (cam.tz - cam.zoom) * cg; cam.px += (cam.tx - cam.px) * cg; cam.py += (cam.ty - cam.py) * cg
    if (Math.abs(cam.tz - cam.zoom) + Math.abs(cam.tx - cam.px) + Math.abs(cam.ty - cam.py) > 0.0005) busy = true
    else { cam.zoom = cam.tz; cam.px = cam.tx; cam.py = cam.ty }
    var up = uploads.shift()
    if (up) {
      if (cache.get(up.i) !== up.c || up.src < up.c.have) up.bm.close()
      else { renderer.set(up.c, up.bm); up.c.have = up.src }
      if (uploads.length) busy = true
    }
    for (var i = 0; i < turns.length; i++) stepTurn(turns[i], dt)
    var finished = turns.filter(function (t) { return t.finish })
    if (turns.length) busy = true
    renderer.draw()
    finished.forEach(settled)
    if (finished.length) busy = true
    stats.frames++
    if (busy || needDraw) { needDraw = false; raf = requestAnimationFrame(frame) }
  }
  var stats = { frames: 0 }

  // ---------------------------------------------------------------- the toolbar
  var viewB = document.querySelector('[data-view]'), goForm = document.querySelector('[data-go]'), goIn = document.querySelector('[data-page]'), prevB = document.querySelector('[data-prev]'), nextB = document.querySelector('[data-next]')
  var thumbsB = document.querySelector('[data-thumbs]'), strip = document.querySelector('[data-strip]'), fullB = document.querySelector('[data-full]')
  var zinB = document.querySelector('[data-zoom-in]'), zoutB = document.querySelector('[data-zoom-out]')
  function say() {
    var v = visiblePages().map(function (i) { return i + 1 }).sort(function (a, b) { return a - b })
    var word = v.length > 1 ? v[0] + '–' + v[v.length - 1] : String(v[0] || 1)
    if (document.activeElement !== goIn) goIn.value = word
    goIn.style.width = Math.max(4, word.length + 2) + 'ch'
    viewB.hidden = narrow
    var label = single ? 'Show two pages' : 'Show one page'
    viewB.setAttribute('aria-label', label); viewB.title = label
    viewB.setAttribute('data-mode', single ? 'single' : 'double')
    prevB.disabled = k <= 0; nextB.disabled = k >= KMAX
    zoutB.disabled = cam.tz <= 1.001; zinB.disabled = cam.tz >= 3.99
    if (!strip.hidden) markThumb()
  }
  viewB.addEventListener('click', function () {
    viewMode = viewMode === 'single' ? 'double' : 'single'
    layout()
    cam.cx = centreTarget()
    camTarget()
    fit(); clampPan(); wantPages(); say(); wake()
  })
  // The page finder. The box shows the pages on show; a typed number past the end goes to the last page.
  document.querySelector('[data-total]').textContent = '/ ' + N
  function goTyped() {
    var n = parseInt(goIn.value, 10)
    if (!isNaN(n)) goToPage(clamp(n, 1, N) - 1)
    say()
  }
  goIn.addEventListener('focus', function () {
    goIn.value = String(visiblePages().map(function (i) { return i + 1 }).sort(function (a, b) { return a - b })[0] || 1)
    goIn.select()
  })
  goIn.addEventListener('blur', function () { goTyped() })
  goIn.addEventListener('keydown', function (e) {
    e.stopPropagation()
    if (e.key === 'Escape') { goIn.value = ''; goIn.blur() }
  })
  goForm.addEventListener('submit', function (e) { e.preventDefault(); goIn.blur() })
  prevB.addEventListener('click', function () { turnBy(-1) })
  nextB.addEventListener('click', function () { turnBy(1) })
  zinB.addEventListener('click', function () { setZoom(cam.tz * 1.45) })
  zoutB.addEventListener('click', function () { setZoom(cam.tz / 1.45) })
  if (!(document.fullscreenEnabled || document.webkitFullscreenEnabled)) fullB.hidden = true
  fullB.addEventListener('click', function () {
    var el = document.documentElement
    if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document)
    else (el.requestFullscreen || el.webkitRequestFullscreen).call(el)
  })
  var built = false
  function buildStrip() {
    if (built) return
    built = true
    var seen = new IntersectionObserver(function (es) {
      es.forEach(function (e) {
        if (!e.isIntersecting) return
        seen.unobserve(e.target)
        var i = Number(e.target.getAttribute('data-page')), c = e.target.querySelector('canvas'), p = PAGES[i]
        pageBlob(i, 200).then(function (b) { return createImageBitmap(b) }).then(function (bm) {
          c.width = bm.width; c.height = bm.height
          c.getContext('2d').drawImage(bm, 0, 0); bm.close()
        }).catch(function () {})
      })
    }, { root: strip, rootMargin: '240px' })
    if (BOOK < 0) strip.dir = 'rtl'; else strip.dir = 'ltr'
    PAGES.forEach(function (p, i) {
      var b = document.createElement('button')
      b.type = 'button'; b.className = 'mg-th'; b.setAttribute('data-page', String(i)); b.setAttribute('aria-label', String(i + 1))
      var c = document.createElement('canvas'); c.width = 74; c.height = Math.round(74 * p.h / p.w)
      var n = document.createElement('span'); n.textContent = String(i + 1)
      b.append(c, n)
      b.addEventListener('click', function () { goToPage(i) })
      strip.append(b)
      seen.observe(b)
    })
  }
  function goToPage(i) { jump(single ? i : Math.ceil(i / 2)) }
  function markThumb() {
    var v = visiblePages(), first = null
    strip.querySelectorAll('.mg-th').forEach(function (b) {
      var on = v.indexOf(Number(b.getAttribute('data-page'))) >= 0
      if (on) { b.setAttribute('aria-current', 'true'); first = first || b } else b.removeAttribute('aria-current')
    })
    if (first) first.scrollIntoView({ block: 'nearest', inline: 'center' })
  }
  function showStrip(on) {
    if (on) buildStrip()
    strip.hidden = !on
    thumbsB.setAttribute('aria-expanded', on ? 'true' : 'false')
    resized()
    if (on) markThumb()
  }
  thumbsB.addEventListener('click', function () { showStrip(strip.hidden) })
  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.altKey || e.metaKey) return
    var key = e.key
    // an arrow turns the page on its own side
    if (key === 'ArrowRight' || key === 'ArrowLeft') { turnBy((key === 'ArrowRight') === (BOOK > 0) ? 1 : -1); e.preventDefault() }
    else if (key === 'Home') { jump(0); e.preventDefault() }
    else if (key === 'End') { jump(KMAX); e.preventDefault() }
    else if (key === 'Escape') {
      if (document.fullscreenElement) return
      if (cam.tz > 1.03) setZoom(1)
      else if (!strip.hidden) showStrip(false)
    }
  })

  // A long press on a phone would open the browser's menu in the middle of a drag.
  ;[stage, strip].forEach(function (el) {
    el.addEventListener('contextmenu', function (e) { e.preventDefault() })
    el.addEventListener('dragstart', function (e) { e.preventDefault() })
  })

  // ---------------------------------------------------------------- start
  function resized() {
    var wasSingle = single
    var nowSingle = readView()
    // a phone keyboard opening for the page finder must not change the layout
    if (nowSingle !== wasSingle && document.activeElement !== goIn) { layout(); cam.cx = centreTarget() }
    fit(); renderer.size(); clampPan(); wantPages(); say(); wake()
  }
  layout()
  fit()
  cam.cx = centreTarget()
  var low = navigator.deviceMemory !== undefined && navigator.deviceMemory <= 2
  try { renderer = low ? null : new WebGLBook() } catch (e) { renderer = null }
  if (renderer && !renderer.draw) renderer = null
  if (!renderer) {
    var fresh = canvas.cloneNode(false)
    canvas.parentNode.replaceChild(fresh, canvas)
    canvas = fresh
    html.classList.add('mg-flat')
    renderer = new FlatBook()
    fit()
  }
  renderer.size()
  wantPages(); say(); wake()
  new ResizeObserver(resized).observe(stage)
  document.addEventListener('visibilitychange', function () { if (!document.hidden) wake() })
  // read-only, for tests/e2e.mjs
  window.__mag = { state: function () { return { k: k, kmax: KMAX, single: single, turns: turns.length, zoom: cam.tz, webgl: !html.classList.contains('mg-flat'), loaded: cache.size, frames: stats.frames, page: visiblePages(), air: turns.map(function (t) { return { leaf: t.leaf, mode: t.mode, peek: t.peek, q: [t.qx, t.qy], p: [t.px, t.py], f: t.f, nx: t.nx } }) } }, screen: function (x, y) { var a = mvp(), X = a[0] * x + a[4] * y + a[12], Y = a[1] * x + a[5] * y + a[13], Wc = a[3] * x + a[7] * y + a[15]; var r = stage.getBoundingClientRect(); return { x: r.left + ((X / Wc) * 0.5 + 0.5) * cam.vw, y: r.top + (0.5 - (Y / Wc) * 0.5) * cam.vh } }, cx: function () { return cam.cx }, W: W }
})()
