import { DIM } from './layout.js';

const $ = (id) => document.getElementById(id);

export class Hud {
  constructor(s) {
    this.s = s;
    this.el = {
      hud: $('hud'),
      deptPath: $('dept-path'),
      deptName: $('dept-name'),
      deptCount: $('dept-count'),
      crosshair: $('crosshair'),
      doorHint: $('door-hint'),
      card: $('product-card'),
      pcName: $('pc-name'),
      pcType: $('pc-type'),
      pcPrice: $('pc-price'),
      pcMeta: $('pc-meta'),
      pcAction: $('pc-action'),
      stream: $('stream-status'),
      help: $('help'),
      minimap: $('minimap'),
      start: $('start'),
      startDept: $('start-dept'),
      startProgress: $('start-progress'),
      startStatus: $('start-status'),
      startButton: $('start-button'),
      startHelp: $('start-help'),
      pause: $('pause'),
      pauseDept: $('pause-dept'),
      resume: $('resume-button'),
      site: $('site-button'),
      leave: $('leave-button'),
      pauseHelp: $('pause-help'),
      fade: $('fade'),
      fadeText: $('fade-text'),
      close: $('close-button'),
      zoom: $('zoom'),
    };
    const e = this.el;
    e.help.innerHTML = s.help;
    e.startHelp.innerHTML = s.help;
    e.pauseHelp.innerHTML = s.help;
    e.startButton.textContent = s.start;
    e.resume.textContent = s.resume;
    e.site.textContent = s.showOnSite;
    e.leave.textContent = s.leave;
    e.pcAction.textContent = s.openProduct;
    this.mapCtx = e.minimap.getContext('2d');
    this.mapStatic = null;
    this.lastProduct = null;
  }

  setDept(node, ancestors, countText) {
    this.el.deptPath.textContent = ancestors.map((a) => a.name).join(' › ');
    this.el.deptName.textContent = node.name;
    this.el.deptCount.textContent = countText;
    this.el.startDept.textContent = node.name;
    this.el.pauseDept.textContent = node.name;
  }

  setProgress(fraction, text) {
    this.el.startProgress.style.width = `${Math.round(fraction * 100)}%`;
    this.el.startStatus.textContent = text;
  }

  setReady(text) {
    this.setProgress(1, text);
    this.el.startButton.disabled = false;
    this.el.startButton.focus();
  }

  showStart(show) {
    this.el.start.hidden = !show;
  }

  showPause(show) {
    this.el.pause.hidden = !show;
  }

  showHud(show) {
    this.el.hud.hidden = !show;
  }

  fade(on, text = '') {
    this.setFadeText(text);
    this.el.fade.classList.toggle('is-clear', !on);
    return new Promise((r) => setTimeout(r, on ? 460 : 0));
  }

  setFadeText(main, sub = '') {
    this.el.fadeText.textContent = main;
    if (sub) {
      const small = document.createElement('small');
      small.textContent = sub;
      this.el.fadeText.append(small);
    }
  }

  setProduct(display) {
    if (display === this.lastProduct) return;
    this.lastProduct = display;
    this.el.crosshair.classList.toggle('is-target', !!display);
    if (!display) {
      this.el.card.hidden = true;
      return;
    }
    const p = display.product;
    const { s } = this;
    const { aisle, bin } = display.location;
    this.el.pcName.textContent = p.name;
    this.el.pcType.textContent = [p.type, p.measure].filter(Boolean).join(', ');
    this.el.pcPrice.innerHTML = '';
    this.el.pcPrice.append(p.price);
    if (p.prevPrice) {
      const small = document.createElement('small');
      small.textContent = p.prevPrice;
      this.el.pcPrice.append(small);
    }
    const status = display.state === 'model' ? '' : s.loadingModel;
    const meta = [
      `${s.pickup}: ${s.aisle} ${aisle} · ${s.bin} ${String(bin).padStart(2, '0')}`,
      p.rating ? s.rating(p.rating, p.ratingCount) : null,
      status,
    ].filter(Boolean);
    this.el.pcMeta.textContent = '';
    for (const line of meta) {
      const div = document.createElement('div');
      div.textContent = line;
      this.el.pcMeta.append(div);
    }
    this.el.card.hidden = false;
  }

  refreshProduct(display) {
    this.lastProduct = null;
    this.setProduct(display);
  }

  setDoorHint(text) {
    this.el.doorHint.hidden = !text;
    if (text) this.el.doorHint.textContent = text;
  }

  setZoom(factor) {
    const text = factor > 1.05 ? `${factor.toFixed(1)}×` : '';
    if (text !== this.zoomText) {
      this.zoomText = text;
      this.el.zoom.textContent = text;
    }
  }

  setStream(text) {
    this.el.stream.textContent = text;
  }

  // --- Minimap -----------------------------------------------------------------

  setMap(plan, doors) {
    const size = this.el.minimap.width;
    const pad = 12;
    const { bounds } = plan;
    const w = bounds.x1 - bounds.x0;
    const h = bounds.z1 - bounds.z0;
    const scale = Math.min((size - pad * 2) / w, (size - pad * 2) / h);
    const ox = size / 2 - ((bounds.x0 + bounds.x1) / 2) * scale;
    const oy = size / 2 - ((bounds.z0 + bounds.z1) / 2) * scale;
    this.map = { scale, toX: (x) => ox + x * scale, toY: (z) => oy + z * scale };
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const { toX, toY } = this.map;
    const cs = DIM.cell * scale;
    for (const cell of plan.cells.values()) {
      g.fillStyle = cell.room ? '#e3d5bd' : cell.kind === 'shortcut' ? '#f3e7a6' : '#f7f7f5';
      g.fillRect(toX(cell.x) - cs / 2, toY(cell.z) - cs / 2, cs + 0.5, cs + 0.5);
    }
    g.fillStyle = '#b49a74';
    for (const room of plan.rooms) {
      for (const p of room.placements) g.fillRect(toX(p.x) - 1.5, toY(p.z) - 1.5, 3, 3);
    }
    // The path.
    g.strokeStyle = 'rgba(255,200,0,0.9)';
    g.lineWidth = 2;
    g.beginPath();
    plan.path.forEach((p, i) => (i ? g.lineTo(toX(p.x), toY(p.z)) : g.moveTo(toX(p.x), toY(p.z))));
    g.stroke();
    g.strokeStyle = '#8b8f96';
    g.lineWidth = 1;
    for (const p of plan.partitions) {
      g.beginPath();
      g.moveTo(toX(p.ax), toY(p.az));
      g.lineTo(toX(p.bx), toY(p.bz));
      g.stroke();
    }
    g.strokeStyle = '#0058a3';
    g.lineWidth = 2.5;
    for (const e of plan.outerEdges) {
      g.beginPath();
      g.moveTo(toX(e.ax), toY(e.az));
      g.lineTo(toX(e.bx), toY(e.bz));
      g.stroke();
    }
    for (const d of doors) {
      g.fillStyle = d.kind === 'link' ? '#ffd300' : '#ffffff';
      g.strokeStyle = '#0058a3';
      g.lineWidth = 1.5;
      const r = Math.max(3, 1.2 * scale);
      g.fillRect(toX(d.x) - r, toY(d.z) - r, r * 2, r * 2);
      g.strokeRect(toX(d.x) - r, toY(d.z) - r, r * 2, r * 2);
    }
    this.mapStatic = c;
  }

  drawMap(player, people) {
    if (!this.mapStatic) return;
    const g = this.mapCtx;
    const size = this.el.minimap.width;
    const { toX, toY } = this.map;
    g.clearRect(0, 0, size, size);
    g.drawImage(this.mapStatic, 0, 0);
    for (const p of people) {
      if (p.hidden > 0) continue;
      g.fillStyle = p.kind === 'staff' ? '#ffd300' : 'rgba(40,40,40,0.75)';
      g.beginPath();
      g.arc(toX(p.pos.x), toY(p.pos.y), 2, 0, Math.PI * 2);
      g.fill();
    }
    const x = toX(player.position.x);
    const y = toY(player.position.z);
    g.save();
    g.translate(x, y);
    g.rotate(-player.yaw);
    g.fillStyle = '#e4002b';
    g.strokeStyle = '#fff';
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(0, -8);
    g.lineTo(5.5, 6);
    g.lineTo(0, 3);
    g.lineTo(-5.5, 6);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
  }
}
