// ============================================================================
// Nomograma de Siggaard-Andersen — Frontend v2
// Bandas de confianza (límite superior + inferior) + modo día/noche
// ============================================================================

// --- Tema ---
function getThemeColors() {
  const style = getComputedStyle(document.documentElement);
  const get = (name) => style.getPropertyValue(name).trim();
  return {
    bg:           get('--svg-bg'),
    grid:         get('--svg-grid'),
    gridMinor:    get('--svg-grid-minor'),
    axis:         get('--svg-axis'),
    label:        get('--svg-label'),
    hco3:         get('--svg-hco3'),
    hco3Minor:    get('--svg-hco3-minor'),
    metAcidAcute:     get('--svg-met-acid-acute'),
    metAcidAcuteBand: get('--svg-met-acid-acute-band'),
    metAcidChronic:     get('--svg-met-acid-chronic'),
    metAcidChronicBand: get('--svg-met-acid-chronic-band'),
    respAcidAcute:     get('--svg-resp-acid-acute'),
    respAcidAcuteBand: get('--svg-resp-acid-acute-band'),
    respAcidChronic:     get('--svg-resp-acid-chronic'),
    respAcidChronicBand: get('--svg-resp-acid-chronic-band'),
    respAlkAcute:     get('--svg-resp-alk-acute'),
    respAlkAcuteBand: get('--svg-resp-alk-acute-band'),
    respAlkChronic:     get('--svg-resp-alk-chronic'),
    respAlkChronicBand: get('--svg-resp-alk-chronic-band'),
    metAlkAcute:     get('--svg-met-alk-acute'),
    metAlkAcuteBand: get('--svg-met-alk-acute-band'),
    metAlkChronic:     get('--svg-met-alk-chronic'),
    metAlkChronicBand: get('--svg-met-alk-chronic-band'),
    // Zone colors (from main CSS vars)
    normal:       get('--green'),
    metAcid:      get('--red'),
    metAlkZone:   get('--blue'),
    respAcid:     get('--orange'),
    respAlk:      get('--cyan'),
    gold:         get('--gold'),
    text:         get('--text'),
  };
}

// --- Mapeo de coordenadas del nomograma ---
const SVG = {
  xMin: 70, xMax: 520,   // pH 6.8 → 7.8
  yMin: 50, yMax: 500,   // PCO2 120 → 10 (inverted: top = low pCO2)
  pHRange: [6.8, 7.8],
  pCO2Range: [10, 120],
};

function pHtoX(pH) {
  const ratio = (pH - SVG.pHRange[0]) / (SVG.pHRange[1] - SVG.pHRange[0]);
  return SVG.xMin + ratio * (SVG.xMax - SVG.xMin);
}

function pCO2toY(pCO2) {
  const logMin = Math.log10(SVG.pCO2Range[0]);
  const logMax = Math.log10(SVG.pCO2Range[1]);
  const ratio = (Math.log10(pCO2) - logMin) / (logMax - logMin);
  return SVG.yMin + (1 - ratio) * (SVG.yMax - SVG.yMin);
}

// Helper: crear elemento SVG
function el(tag, attrs) {
  const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

// Helper: generar puntos de una curva de compensación en el plano pH-pCO2
// Dada una función hco3(pCO2), calcula los puntos (pH, pCO2) que caen dentro del rango
function curvePoints(hco3Fn, pCO2Start, pCO2End, step = 1) {
  const pts = [];
  for (let pCO2 = pCO2Start; pCO2 <= pCO2End; pCO2 += step) {
    const hco3 = hco3Fn(pCO2);
    if (hco3 < 3 || hco3 > 60) continue;
    const pH = 6.1 + Math.log10(hco3 / (0.03 * pCO2));
    if (pH >= SVG.pHRange[0] && pH <= SVG.pHRange[1]) {
      pts.push({ pH, pCO2, x: pHtoX(pH), y: pCO2toY(pCO2) });
    }
  }
  return pts;
}

// Helper: convertir puntos a string de polyline
function ptsToStr(pts) {
  return pts.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
}

// Helper: crear un polígono (banda) entre dos curvas
function bandPolygon(lowerCurve, upperCurve) {
  // lowerCurve y upperCurve son arrays de {x, y}
  // El polígono va por lowerCurve de izquierda a derecha, luego por upperCurve de derecha a izquierda
  const lower = lowerCurve.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  const upper = upperCurve.slice().reverse().map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`);
  return lower.concat(upper).join(' ');
}

// --- Limpiar y redibujar todo ---
function redrawAll() {
  const C = getThemeColors();
  const svg = document.getElementById('nomogram');

  // Fondo
  document.getElementById('svg-bg').setAttribute('fill', C.bg);
  // Ejes
  document.getElementById('axis-x').setAttribute('stroke', C.axis);
  document.getElementById('axis-x').setAttribute('stroke-width', '1.5');
  document.getElementById('axis-y').setAttribute('stroke', C.axis);
  document.getElementById('axis-y').setAttribute('stroke-width', '1.5');
  // Títulos de ejes
  document.getElementById('axis-x-title').setAttribute('fill', C.label);
  document.getElementById('axis-y-title').setAttribute('fill', C.label);

  // Limpiar capas
  ['grid-pH', 'grid-pCO2', 'hco3-lines', 'compensation-lines', 'confidence-limits', 'bands', 'zones'].forEach(id => {
    const g = document.getElementById(id);
    if (g) g.innerHTML = '';
  });

  drawGrid(C);
  drawHCO3Lines(C);
  drawZones(C);
  drawConfidenceBands(C);
  drawCompensationLines(C);
}

// --- Grid ---
function drawGrid(C) {
  // pH grid (every 0.05, major every 0.10)
  const gridPH = document.getElementById('grid-pH');
  for (let pH = 6.80; pH <= 7.80 + 0.001; pH += 0.05) {
    const x = pHtoX(pH);
    const isMajor = Math.abs(Math.round(pH * 100) % 10) < 1;
    gridPH.appendChild(el('line', {
      x1: x, y1: SVG.yMin, x2: x, y2: SVG.yMax,
      stroke: isMajor ? C.grid : C.gridMinor,
      'stroke-width': isMajor ? '0.8' : '0.4',
    }));
    if (isMajor) {
      const t = el('text', {
        x: x, y: SVG.yMax + 16, 'text-anchor': 'middle',
        fill: C.label, 'font-size': '9', 'font-family': 'sans-serif',
      });
      t.textContent = pH.toFixed(2);
      gridPH.appendChild(t);
    }
  }

  // PCO2 grid (log scale)
  const gridPCO2 = document.getElementById('grid-pCO2');
  const pco2Vals = [10, 15, 20, 25, 30, 40, 50, 60, 80, 100, 120];
  for (const pco2 of pco2Vals) {
    const y = pCO2toY(pco2);
    const isMajor = [10, 20, 40, 80, 120].includes(pco2);
    gridPCO2.appendChild(el('line', {
      x1: SVG.xMin, y1: y, x2: SVG.xMax, y2: y,
      stroke: isMajor ? C.grid : C.gridMinor,
      'stroke-width': isMajor ? '0.8' : '0.4',
    }));
    if (isMajor) {
      const t = el('text', {
        x: SVG.xMin - 8, y: y + 3, 'text-anchor': 'end',
        fill: C.label, 'font-size': '9', 'font-family': 'sans-serif',
      });
      t.textContent = pco2;
      gridPCO2.appendChild(t);
    }
  }
}

// --- Zonas diagnósticas ---
function drawZones(C) {
  const zonesG = document.getElementById('zones');

  // Zona normal: pH 7.35-7.45, PCO2 35-45
  const nx1 = pHtoX(7.35), nx2 = pHtoX(7.45);
  const ny1 = pCO2toY(35), ny2 = pCO2toY(45);
  zonesG.appendChild(el('polygon', {
    points: `${nx1},${ny1} ${nx2},${ny1} ${nx2},${ny2} ${nx1},${ny2}`,
    fill: C.normal, 'fill-opacity': '0.10',
    stroke: C.normal, 'stroke-width': '1', 'stroke-dasharray': '4,2',
  }));
  const nLabel = el('text', {
    x: (nx1 + nx2) / 2, y: (ny1 + ny2) / 2, 'text-anchor': 'middle',
    fill: C.normal, 'font-size': '8', 'font-family': 'sans-serif', 'font-weight': 'bold',
  });
  nLabel.textContent = 'Normal';
  zonesG.appendChild(nLabel);

  // Acidosis metabólica: pH < 7.35, PCO2 bajo-normal (zona sin etiqueta, las bandas ya etiquetan)
  const maX1 = pHtoX(6.8), maX2 = pHtoX(7.35);
  const maY1 = pCO2toY(10), maY2 = pCO2toY(40);
  zonesG.appendChild(el('polygon', {
    points: `${maX1},${maY1} ${maX2},${maY1} ${maX2},${maY2} ${maX1},${maY2}`,
    fill: C.metAcid, 'fill-opacity': '0.04',
    stroke: C.metAcid, 'stroke-width': '0.5', 'stroke-dasharray': '3,2',
  }));

  // Alcalosis metabólica: pH > 7.45, PCO2 normal-alto (zona sin etiqueta)
  const malkX1 = pHtoX(7.45), malkX2 = pHtoX(7.8);
  const malkY1 = pCO2toY(40), malkY2 = pCO2toY(120);
  zonesG.appendChild(el('polygon', {
    points: `${malkX1},${malkY1} ${malkX2},${malkY1} ${malkX2},${malkY2} ${malkX1},${malkY2}`,
    fill: C.metAlkZone, 'fill-opacity': '0.04',
    stroke: C.metAlkZone, 'stroke-width': '0.5', 'stroke-dasharray': '3,2',
  }));

  // Acidosis respiratoria: pH < 7.35, PCO2 > 45 (zona sin etiqueta)
  const raX1 = pHtoX(6.8), raX2 = pHtoX(7.35);
  const raY1 = pCO2toY(45), raY2 = pCO2toY(120);
  zonesG.appendChild(el('polygon', {
    points: `${raX1},${raY1} ${raX2},${raY1} ${raX2},${raY2} ${raX1},${raY2}`,
    fill: C.respAcid, 'fill-opacity': '0.04',
    stroke: C.respAcid, 'stroke-width': '0.5', 'stroke-dasharray': '3,2',
  }));

  // Alcalosis respiratoria: pH > 7.45, PCO2 < 35 (zona sin etiqueta)
  const ralkX1 = pHtoX(7.45), ralkX2 = pHtoX(7.8);
  const ralkY1 = pCO2toY(10), ralkY2 = pCO2toY(35);
  zonesG.appendChild(el('polygon', {
    points: `${ralkX1},${ralkY1} ${ralkX2},${ralkY1} ${ralkX2},${ralkY2} ${ralkX1},${ralkY2}`,
    fill: C.respAlk, 'fill-opacity': '0.04',
    stroke: C.respAlk, 'stroke-width': '0.5', 'stroke-dasharray': '3,2',
  }));
}

// --- Isobandas de HCO3 ---
function drawHCO3Lines(C) {
  const container = document.getElementById('hco3-lines');
  const hco3Values = [10, 15, 20, 24, 30, 40, 50];
  for (const hco3 of hco3Values) {
    const pts = curvePoints(() => hco3, 10, 120, 2);
    if (pts.length < 2) continue;
    const isNormal = hco3 === 24;
    container.appendChild(el('polyline', {
      points: ptsToStr(pts),
      fill: 'none',
      stroke: isNormal ? C.hco3 : C.hco3Minor,
      'stroke-width': isNormal ? '1.5' : '0.6',
      'stroke-dasharray': isNormal ? '' : '4,2',
      opacity: isNormal ? '0.7' : '0.5',
    }));
    // Label
    if (pts.length > 0) {
      const last = pts[pts.length - 1];
      const t = el('text', {
        x: last.x + 4, y: last.y - 3,
        fill: C.hco3, 'font-size': '8', 'font-family': 'sans-serif',
        'font-weight': isNormal ? 'bold' : 'normal',
      });
      t.textContent = `HCO₃⁻ ${hco3}`;
      container.appendChild(t);
    }
  }
}

// --- Bandas de confianza ---
// Cada banda tiene un límite superior y un límite inferior, formando un área
// Si el punto del paciente cae DENTRO de la banda → compensación apropiada
// Si cae FUERA → trastorno mixto o compensación inadecuada
function drawConfidenceBands(C) {
  const bandsG = document.getElementById('bands');
  const limitsG = document.getElementById('confidence-limits');

  // ===================================================================
  // 1. Acidosis metabólica AGUDA — sin compensación respiratoria
  //    pCO2 se mantiene en rango normal (35-45 mmHg)
  //    Límite inferior: pCO2 = 35
  //    Límite superior: pCO2 = 45
  // ===================================================================
  const metAcidAcuteLower = curvePoints(() => 24, 35, 45, 1);  // HCO3 que da pH con pCO2=35
  // Para la banda aguda, pCO2 está fijo entre 35-45, HCO3 varía
  // Mejor enfoque: generar las curvas a pCO2=35 y pCO2=45
  const metAcidAcuteLo = [];  // pCO2 = 35 (límite bajo del normal)
  const metAcidAcuteHi = [];  // pCO2 = 45 (límite alto del normal)
  for (let hco3 = 5; hco3 <= 24; hco3 += 0.5) {
    const pH_lo = 6.1 + Math.log10(hco3 / (0.03 * 35));
    const pH_hi = 6.1 + Math.log10(hco3 / (0.03 * 45));
    if (pH_lo >= SVG.pHRange[0] && pH_lo <= SVG.pHRange[1])
      metAcidAcuteLo.push({ x: pHtoX(pH_lo), y: pCO2toY(35) });
    if (pH_hi >= SVG.pHRange[0] && pH_hi <= SVG.pHRange[1])
      metAcidAcuteHi.push({ x: pHtoX(pH_hi), y: pCO2toY(45) });
  }

  if (metAcidAcuteLo.length > 1 && metAcidAcuteHi.length > 1) {
    bandsG.appendChild(el('polygon', {
      points: bandPolygon(metAcidAcuteLo, metAcidAcuteHi),
      fill: C.metAcidAcuteBand, stroke: 'none',
    }));
  }
  for (const [pts, color] of [
    [metAcidAcuteLo, C.metAcidAcute],
    [metAcidAcuteHi, C.metAcidAcute],
  ]) {
    if (pts.length > 1) {
      limitsG.appendChild(el('polyline', {
        points: ptsToStr(pts), fill: 'none',
        stroke: color, 'stroke-width': '0.8',
        'stroke-dasharray': '4,3', opacity: '0.5',
      }));
    }
  }

  // ===================================================================
  // 2. Acidosis metabólica CRÓNICA — con compensación respiratoria
  //    pCO2 = 1.5*HCO3 + 8 ± 2
  //    Límite inferior: pCO2 = 1.5*HCO3 + 6
  //    Límite superior: pCO2 = 1.5*HCO3 + 10
  // ===================================================================
  const metAcidChronLower = curvePoints(pCO2 => (pCO2 - 6) / 1.5, 15, 70, 1);
  const metAcidChronUpper = curvePoints(pCO2 => (pCO2 - 10) / 1.5, 15, 70, 1);

  if (metAcidChronLower.length > 1 && metAcidChronUpper.length > 1) {
    bandsG.appendChild(el('polygon', {
      points: bandPolygon(metAcidChronLower, metAcidChronUpper),
      fill: C.metAcidChronicBand, stroke: 'none',
    }));
  }
  for (const [pts, color] of [
    [metAcidChronLower, C.metAcidChronic],
    [metAcidChronUpper, C.metAcidChronic],
  ]) {
    if (pts.length > 1) {
      limitsG.appendChild(el('polyline', {
        points: ptsToStr(pts), fill: 'none',
        stroke: color, 'stroke-width': '0.8',
        'stroke-dasharray': '4,3', opacity: '0.5',
      }));
    }
  }

  // ===================================================================
  // 2. Acidosis respiratoria — Bandas aguda y crónica
  //    Aguda:  HCO3 = 24 + 1.0 * (ΔpCO2/10)   ± 2 mEq/L
  //    Crónica: HCO3 = 24 + 3.5 * (ΔpCO2/10)  ± 2 mEq/L
  //    Banda entre aguda y crónica = zona de transición
  // ===================================================================
  const respAcidAcute  = curvePoints(pCO2 => 24 + 1.0 * (pCO2 - 40) / 10, 40, 120, 1);
  const respAcidChron  = curvePoints(pCO2 => 24 + 3.5 * (pCO2 - 40) / 10, 40, 120, 1);
  // Límites con ±2 mEq/L
  const respAcidAcuteLo = curvePoints(pCO2 => 24 + 1.0 * (pCO2 - 40) / 10 - 2, 40, 120, 1);
  const respAcidAcuteHi = curvePoints(pCO2 => 24 + 1.0 * (pCO2 - 40) / 10 + 2, 40, 120, 1);
  const respAcidChronLo = curvePoints(pCO2 => 24 + 3.5 * (pCO2 - 40) / 10 - 2, 40, 120, 1);
  const respAcidChronHi = curvePoints(pCO2 => 24 + 3.5 * (pCO2 - 40) / 10 + 2, 40, 120, 1);

  // Banda de confianza aguda
  if (respAcidAcuteLo.length > 1 && respAcidAcuteHi.length > 1) {
    bandsG.appendChild(el('polygon', {
      points: bandPolygon(respAcidAcuteLo, respAcidAcuteHi),
      fill: C.respAcidAcuteBand, stroke: 'none',
    }));
  }
  // Banda de confianza crónica
  if (respAcidChronLo.length > 1 && respAcidChronHi.length > 1) {
    bandsG.appendChild(el('polygon', {
      points: bandPolygon(respAcidChronLo, respAcidChronHi),
      fill: C.respAcidChronicBand, stroke: 'none',
    }));
  }

  // Límites
  for (const [pts, color] of [
    [respAcidAcuteLo, C.respAcidAcute],
    [respAcidAcuteHi, C.respAcidAcute],
    [respAcidChronLo, C.respAcidChronic],
    [respAcidChronHi, C.respAcidChronic],
  ]) {
    if (pts.length > 1) {
      limitsG.appendChild(el('polyline', {
        points: ptsToStr(pts), fill: 'none',
        stroke: color, 'stroke-width': '0.7',
        'stroke-dasharray': '4,3', opacity: '0.45',
      }));
    }
  }

  // ===================================================================
  // 3. Alcalosis respiratoria — Bandas aguda y crónica
  //    Aguda:  HCO3 = 24 - 2.0 * (ΔpCO2/10)   ± 2 mEq/L
  //    Crónica: HCO3 = 24 - 4.5 * (ΔpCO2/10)  ± 2 mEq/L
  // ===================================================================
  const respAlkAcuteLo = curvePoints(pCO2 => 24 - 2.0 * (40 - pCO2) / 10 - 2, 10, 40, 1);
  const respAlkAcuteHi = curvePoints(pCO2 => 24 - 2.0 * (40 - pCO2) / 10 + 2, 10, 40, 1);
  const respAlkChronLo = curvePoints(pCO2 => 24 - 4.5 * (40 - pCO2) / 10 - 2, 10, 40, 1);
  const respAlkChronHi = curvePoints(pCO2 => 24 - 4.5 * (40 - pCO2) / 10 + 2, 10, 40, 1);

  if (respAlkAcuteLo.length > 1 && respAlkAcuteHi.length > 1) {
    bandsG.appendChild(el('polygon', {
      points: bandPolygon(respAlkAcuteLo, respAlkAcuteHi),
      fill: C.respAlkAcuteBand, stroke: 'none',
    }));
  }
  if (respAlkChronLo.length > 1 && respAlkChronHi.length > 1) {
    bandsG.appendChild(el('polygon', {
      points: bandPolygon(respAlkChronLo, respAlkChronHi),
      fill: C.respAlkChronicBand, stroke: 'none',
    }));
  }

  for (const [pts, color] of [
    [respAlkAcuteLo, C.respAlkAcute],
    [respAlkAcuteHi, C.respAlkAcute],
    [respAlkChronLo, C.respAlkChronic],
    [respAlkChronHi, C.respAlkChronic],
  ]) {
    if (pts.length > 1) {
      limitsG.appendChild(el('polyline', {
        points: ptsToStr(pts), fill: 'none',
        stroke: color, 'stroke-width': '0.7',
        'stroke-dasharray': '4,3', opacity: '0.45',
      }));
    }
  }

  // ===================================================================
  // 4. Alcalosis metabólica AGUDA — sin compensación respiratoria
  //    pCO2 se mantiene en rango normal (35-45 mmHg)
  // ===================================================================
  const metAlkAcuteLo = [];  // pCO2 = 35
  const metAlkAcuteHi = [];  // pCO2 = 45
  for (let hco3 = 24; hco3 <= 50; hco3 += 0.5) {
    const pH_lo = 6.1 + Math.log10(hco3 / (0.03 * 35));
    const pH_hi = 6.1 + Math.log10(hco3 / (0.03 * 45));
    if (pH_lo >= SVG.pHRange[0] && pH_lo <= SVG.pHRange[1])
      metAlkAcuteLo.push({ x: pHtoX(pH_lo), y: pCO2toY(35) });
    if (pH_hi >= SVG.pHRange[0] && pH_hi <= SVG.pHRange[1])
      metAlkAcuteHi.push({ x: pHtoX(pH_hi), y: pCO2toY(45) });
  }

  if (metAlkAcuteLo.length > 1 && metAlkAcuteHi.length > 1) {
    bandsG.appendChild(el('polygon', {
      points: bandPolygon(metAlkAcuteLo, metAlkAcuteHi),
      fill: C.metAlkAcuteBand, stroke: 'none',
    }));
  }
  for (const [pts, color] of [
    [metAlkAcuteLo, C.metAlkAcute],
    [metAlkAcuteHi, C.metAlkAcute],
  ]) {
    if (pts.length > 1) {
      limitsG.appendChild(el('polyline', {
        points: ptsToStr(pts), fill: 'none',
        stroke: color, 'stroke-width': '0.8',
        'stroke-dasharray': '4,3', opacity: '0.5',
      }));
    }
  }

  // ===================================================================
  // 5. Alcalosis metabólica CRÓNICA — con compensación respiratoria
  //    pCO2 esperado = 0.7 * HCO3 + 20 ± 5
  //    Límite inferior: pCO2 = 0.7 * HCO3 + 15
  //    Límite superior: pCO2 = 0.7 * HCO3 + 25
  // ===================================================================
  const metAlkChronLower = curvePoints(pCO2 => (pCO2 - 15) / 0.7, 35, 70, 1);
  const metAlkChronUpper = curvePoints(pCO2 => (pCO2 - 25) / 0.7, 35, 70, 1);

  if (metAlkChronLower.length > 1 && metAlkChronUpper.length > 1) {
    bandsG.appendChild(el('polygon', {
      points: bandPolygon(metAlkChronLower, metAlkChronUpper),
      fill: C.metAlkChronicBand, stroke: 'none',
    }));
  }
  for (const [pts, color] of [
    [metAlkChronLower, C.metAlkChronic],
    [metAlkChronUpper, C.metAlkChronic],
  ]) {
    if (pts.length > 1) {
      limitsG.appendChild(el('polyline', {
        points: ptsToStr(pts), fill: 'none',
        stroke: color, 'stroke-width': '0.8',
        'stroke-dasharray': '4,3', opacity: '0.5',
      }));
    }
  }
}

// --- Líneas centrales de compensación ---
function drawCompensationLines(C) {
  const container = document.getElementById('compensation-lines');

  // Acidosis metabólica aguda (pCO2 = 40, sin compensación)
  // Es una línea horizontal a pCO2=40 en la zona de acidosis
  const metAcidAcuteLine = [];
  for (let hco3 = 5; hco3 <= 24; hco3 += 0.5) {
    const pH = 6.1 + Math.log10(hco3 / (0.03 * 40));
    if (pH >= SVG.pHRange[0] && pH <= SVG.pHRange[1]) {
      metAcidAcuteLine.push({ x: pHtoX(pH), y: pCO2toY(40) });
    }
  }
  if (metAcidAcuteLine.length > 1) {
    container.appendChild(el('polyline', {
      points: ptsToStr(metAcidAcuteLine), fill: 'none',
      stroke: C.metAcidAcute, 'stroke-width': '1.2', opacity: '0.7',
    }));
    const first = metAcidAcuteLine[0];
    const t = el('text', {
      x: first.x + 4, y: first.y - 6, fill: C.metAcidAcute,
      'font-size': '7', 'font-family': 'sans-serif',
    });
    t.textContent = 'Acidosis metabólica aguda';
    container.appendChild(t);
  }

  // Acidosis metabólica crónica (compensación respiratoria, fórmula esperada)
  const metAcidChron = curvePoints(pCO2 => (pCO2 - 8) / 1.5, 15, 70, 1);
  if (metAcidChron.length > 1) {
    container.appendChild(el('polyline', {
      points: ptsToStr(metAcidChron), fill: 'none',
      stroke: C.metAcidChronic, 'stroke-width': '1.5', opacity: '0.7',
    }));
    const first = metAcidChron[0];
    const t = el('text', {
      x: first.x - 4, y: first.y - 6, fill: C.metAcidChronic,
      'font-size': '8', 'font-family': 'sans-serif', 'font-weight': 'bold',
      'text-anchor': 'end',
    });
    t.textContent = 'Acidosis metabólica crónica';
    container.appendChild(t);
  }

  // Acidosis respiratoria aguda (central)
  const raAcute = curvePoints(pCO2 => 24 + 1.0 * (pCO2 - 40) / 10, 40, 120, 1);
  if (raAcute.length > 1) {
    container.appendChild(el('polyline', {
      points: ptsToStr(raAcute), fill: 'none',
      stroke: C.respAcidAcute, 'stroke-width': '1.2', opacity: '0.7',
    }));
    const last = raAcute[raAcute.length - 1];
    const t = el('text', {
      x: last.x + 4, y: last.y - 5, fill: C.respAcidAcute,
      'font-size': '7', 'font-family': 'sans-serif',
    });
    t.textContent = 'Acidosis respiratoria aguda';
    container.appendChild(t);
  }

  // Acidosis respiratoria crónica (central)
  const raChron = curvePoints(pCO2 => 24 + 3.5 * (pCO2 - 40) / 10, 40, 120, 1);
  if (raChron.length > 1) {
    container.appendChild(el('polyline', {
      points: ptsToStr(raChron), fill: 'none',
      stroke: C.respAcidChronic, 'stroke-width': '1.2', opacity: '0.7',
    }));
    const last = raChron[raChron.length - 1];
    const t = el('text', {
      x: last.x + 4, y: last.y + 10, fill: C.respAcidChronic,
      'font-size': '7', 'font-family': 'sans-serif',
    });
    t.textContent = 'Acidosis respiratoria crónica';
    container.appendChild(t);
  }

  // Alcalosis respiratoria aguda (central)
  const ralkAcute = curvePoints(pCO2 => 24 - 2.0 * (40 - pCO2) / 10, 10, 40, 1);
  if (ralkAcute.length > 1) {
    container.appendChild(el('polyline', {
      points: ptsToStr(ralkAcute), fill: 'none',
      stroke: C.respAlkAcute, 'stroke-width': '1.2', opacity: '0.7',
    }));
    const first = ralkAcute[0];
    const t = el('text', {
      x: first.x + 4, y: first.y - 5, fill: C.respAlkAcute,
      'font-size': '7', 'font-family': 'sans-serif',
    });
    t.textContent = 'Alcalosis respiratoria aguda';
    container.appendChild(t);
  }

  // Alcalosis respiratoria crónica (central)
  const ralkChron = curvePoints(pCO2 => 24 - 4.5 * (40 - pCO2) / 10, 10, 40, 1);
  if (ralkChron.length > 1) {
    container.appendChild(el('polyline', {
      points: ptsToStr(ralkChron), fill: 'none',
      stroke: C.respAlkChronic, 'stroke-width': '1.2', opacity: '0.7',
    }));
    const first = ralkChron[0];
    const t = el('text', {
      x: first.x + 4, y: first.y + 10, fill: C.respAlkChronic,
      'font-size': '7', 'font-family': 'sans-serif',
    });
    t.textContent = 'Alcalosis respiratoria crónica';
    container.appendChild(t);
  }

  // Alcalosis metabólica aguda (pCO2 = 40, sin compensación)
  const metAlkAcuteLine = [];
  for (let hco3 = 24; hco3 <= 50; hco3 += 0.5) {
    const pH = 6.1 + Math.log10(hco3 / (0.03 * 40));
    if (pH >= SVG.pHRange[0] && pH <= SVG.pHRange[1]) {
      metAlkAcuteLine.push({ x: pHtoX(pH), y: pCO2toY(40) });
    }
  }
  if (metAlkAcuteLine.length > 1) {
    container.appendChild(el('polyline', {
      points: ptsToStr(metAlkAcuteLine), fill: 'none',
      stroke: C.metAlkAcute, 'stroke-width': '1.2', opacity: '0.7',
    }));
    const last = metAlkAcuteLine[metAlkAcuteLine.length - 1];
    const t = el('text', {
      x: last.x + 4, y: last.y - 8, fill: C.metAlkAcute,
      'font-size': '7', 'font-family': 'sans-serif',
    });
    t.textContent = 'Alcalosis metabólica aguda';
    container.appendChild(t);
  }

  // Alcalosis metabólica crónica (compensación respiratoria)
  const metAlkChronCentral = curvePoints(pCO2 => (pCO2 - 20) / 0.7, 35, 70, 1);
  if (metAlkChronCentral.length > 1) {
    container.appendChild(el('polyline', {
      points: ptsToStr(metAlkChronCentral), fill: 'none',
      stroke: C.metAlkChronic, 'stroke-width': '1.5', opacity: '0.7',
    }));
    const last = metAlkChronCentral[metAlkChronCentral.length - 1];
    const t = el('text', {
      x: last.x + 4, y: last.y, fill: C.metAlkChronic,
      'font-size': '8', 'font-family': 'sans-serif', 'font-weight': 'bold',
    });
    t.textContent = 'Alcalosis metabólica crónica';
    container.appendChild(t);
  }
}

// --- Leyenda ---
function drawLegend(C) {
  const legend = document.getElementById('legend');
  legend.innerHTML = '';
  const items = [
    { color: C.normal, label: 'Normal' },
    { color: C.metAcidAcute, label: 'Acidosis metabólica aguda' },
    { color: C.metAcidChronic, label: 'Acidosis metabólica crónica' },
    { color: C.metAlkAcute, label: 'Alcalosis metabólica aguda' },
    { color: C.metAlkChronic, label: 'Alcalosis metabólica crónica' },
    { color: C.respAcidAcute, label: 'Acidosis respiratoria aguda' },
    { color: C.respAcidChronic, label: 'Acidosis respiratoria crónica' },
    { color: C.respAlkAcute, label: 'Alcalosis respiratoria aguda' },
    { color: C.respAlkChronic, label: 'Alcalosis respiratoria crónica' },
    { color: C.gold, label: 'Paciente' },
  ];
  for (const item of items) {
    const span = document.createElement('span');
    span.className = 'legend-item';
    span.innerHTML = `<span class="dot" style="background:${item.color}"></span> ${item.label}`;
    legend.appendChild(span);
  }
}

// --- Colocar el punto del paciente ---
function plotPatientPoint(pH, pCO2) {
  const x = pHtoX(pH);
  const y = pCO2toY(pCO2);
  const C = getThemeColors();

  const pointGroup = document.getElementById('patient-point');
  pointGroup.style.display = 'block';

  const circle = document.getElementById('point-circle');
  circle.setAttribute('cx', x);
  circle.setAttribute('cy', y);
  circle.setAttribute('fill', C.gold);

  const label = document.getElementById('point-label');
  label.setAttribute('x', x + 10);
  label.setAttribute('y', y - 8);
  label.setAttribute('fill', C.gold);
  label.textContent = `pH ${pH}, pCO₂ ${pCO2}`;
}

// --- Resaltar zona del diagnóstico ---
function highlightZone(zoneId) {
  document.querySelectorAll('#zones polygon').forEach(z => {
    z.setAttribute('fill-opacity', '0.06');
  });
  const zoneMap = {
    'normal': 0,
    'met_acidosis': 1,
    'met_acidosis_comp': 1,
    'met_alkalosis': 2,
    'met_alkalosis_comp': 2,
    'resp_acidosis': 3,
    'resp_acidosis_comp': 3,
    'resp_alkalosis': 4,
    'resp_alkalosis_comp': 4,
    'mixed_acidosis': 3,
    'mixed_alkalosis': 2,
  };
  const idx = zoneMap[zoneId];
  if (idx !== undefined) {
    const polys = document.querySelectorAll('#zones polygon');
    if (polys[idx]) {
      polys[idx].setAttribute('fill-opacity', '0.25');
    }
  }
}

// --- Theme toggle ---
function toggleTheme() {
  const html = document.documentElement;
  const current = html.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  html.setAttribute('data-theme', next);

  const icon = document.getElementById('theme-icon');
  const label = document.getElementById('theme-label');
  if (next === 'light') {
    icon.textContent = '🌙';
    label.textContent = 'Modo noche';
  } else {
    icon.textContent = '☀️';
    label.textContent = 'Modo día';
  }

  // Forzar reflow para que getComputedStyle lea las nuevas variables CSS
  document.documentElement.offsetHeight;

  // Redibujar el SVG con los nuevos colores en el siguiente frame
  requestAnimationFrame(() => {
    redrawAll();

    // Re-plot patient point si existe
    const point = document.getElementById('patient-point');
    if (point.style.display !== 'none') {
      const labelEl = document.getElementById('point-label');
      const text = labelEl.textContent;
      const match = text.match(/pH ([\d.]+), pCO₂ ([\d.]+)/);
      if (match) {
        plotPatientPoint(parseFloat(match[1]), parseFloat(match[2]));
      }
    }

    // Re-highlight zone si hay resultados visibles
    const results = document.getElementById('results');
    if (results.style.display !== 'none') {
      const diagText = document.getElementById('diag-primary').textContent;
      const zoneMap = {
        'Normal': 'normal',
        'Acidosis metabólica': 'met_acidosis',
        'Alcalosis metabólica': 'met_alkalosis',
        'Acidosis respiratoria': 'resp_acidosis',
        'Alcalosis respiratoria': 'resp_alkalosis',
        'Acidosis mixta': 'mixed_acidosis',
        'Alcalosis mixta': 'mixed_alkalosis',
      };
      for (const [text, zoneId] of Object.entries(zoneMap)) {
        if (diagText.includes(text)) {
          highlightZone(zoneId);
          break;
        }
      }
    }
  });
}

// --- Enviar formulario ---
document.getElementById('gasForm').addEventListener('submit', async (e) => {
  e.preventDefault();

  const data = {
    pH: parseFloat(document.getElementById('pH').value),
    pCO2: parseFloat(document.getElementById('pCO2').value),
  };

  const hco3Val = document.getElementById('HCO3').value;
  if (hco3Val) data.HCO3 = parseFloat(hco3Val);

  const pO2Val = document.getElementById('pO2').value;
  if (pO2Val) data.pO2 = parseFloat(pO2Val);

  const saO2Val = document.getElementById('SaO2').value;
  if (saO2Val) data.SaO2 = parseFloat(saO2Val);

  const naVal = document.getElementById('Na').value;
  if (naVal) data.Na = parseFloat(naVal);

  const clVal = document.getElementById('Cl').value;
  if (clVal) data.Cl = parseFloat(clVal);

  const albVal = document.getElementById('Albumin').value;
  if (albVal) data.Albumin = parseFloat(albVal);

  try {
    const resp = await fetch('/api/calculate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });

    if (!resp.ok) {
      const err = await resp.json();
      alert('Error: ' + (err.detail || 'No se pudo calcular'));
      return;
    }

    const result = await resp.json();
    displayResults(result);
    plotPatientPoint(result.input.pH, result.input.pCO2);
    if (result.diagnosis && result.diagnosis.zone_id) {
      highlightZone(result.diagnosis.zone_id);
    }
  } catch (err) {
    alert('Error de conexión: ' + err.message);
  }
});

// --- Mostrar resultados ---
function displayResults(result) {
  const panel = document.getElementById('results');
  panel.style.display = 'block';

  document.getElementById('diag-primary').textContent = result.diagnosis.primary_disorder || '—';
  document.getElementById('diag-severity').textContent = result.diagnosis.severity ? `Severidad: ${result.diagnosis.severity}` : '';
  document.getElementById('diag-compensation').textContent = result.diagnosis.compensation ? `Compensación: ${result.diagnosis.compensation}` : '';

  document.getElementById('r-hco3').textContent = `${result.calculated.HCO3} mEq/L`;
  document.getElementById('r-be').textContent = `${result.calculated.BaseExcess} mEq/L`;
  document.getElementById('r-sbc').textContent = `${result.calculated.StandardBicarbonate} mEq/L`;
  document.getElementById('r-hco3-src').textContent = result.calculated.HCO3_source;

  const flagsList = document.getElementById('r-flags');
  flagsList.innerHTML = '';
  if (result.flags && result.flags.length > 0) {
    result.flags.forEach(f => {
      const li = document.createElement('li');
      li.textContent = f;
      flagsList.appendChild(li);
    });
  } else {
    const li = document.createElement('li');
    li.textContent = 'Todos los parámetros dentro de rango normal.';
    li.style.color = 'var(--green)';
    flagsList.appendChild(li);
  }

  const explList = document.getElementById('r-explanation');
  explList.innerHTML = '';
  if (result.diagnosis.explanation && result.diagnosis.explanation.length > 0) {
    result.diagnosis.explanation.forEach(e => {
      const li = document.createElement('li');
      li.textContent = e;
      explList.appendChild(li);
    });
  }

  const agCard = document.getElementById('card-ag');
  if (result.metabolic_acidosis_detail) {
    agCard.style.display = 'block';
    const ma = result.metabolic_acidosis_detail;
    document.getElementById('r-ag').textContent = `${ma.anion_gap} mEq/L`;

    if (ma.anion_gap_corrected !== null && ma.anion_gap_corrected !== undefined) {
      document.getElementById('r-ag-corr-row').style.display = 'table-row';
      document.getElementById('r-ag-corr').textContent = `${ma.anion_gap_corrected} mEq/L`;
    } else {
      document.getElementById('r-ag-corr-row').style.display = 'none';
    }

    document.getElementById('r-ag-cat').textContent = ma.category;

    const diffList = document.getElementById('r-ag-diff');
    diffList.innerHTML = '';
    ma.differential.forEach(d => {
      const li = document.createElement('li');
      li.textContent = d;
      diffList.appendChild(li);
    });

    if (result.delta_ratio) {
      document.getElementById('r-delta-ratio').textContent = result.delta_ratio.ratio !== null ? result.delta_ratio.ratio : '—';
      document.getElementById('r-delta-interp').textContent = result.delta_ratio.interpretation;
    } else {
      document.getElementById('r-delta-ratio').textContent = '—';
      document.getElementById('r-delta-interp').textContent = '—';
    }
  } else {
    agCard.style.display = 'none';
  }

  panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// --- Limpiar formulario ---
function clearForm() {
  document.getElementById('gasForm').reset();
  document.getElementById('pH').value = '7.40';
  document.getElementById('pCO2').value = '40';
  document.getElementById('results').style.display = 'none';
  document.getElementById('patient-point').style.display = 'none';
  document.querySelectorAll('#zones polygon').forEach(z => z.setAttribute('fill-opacity', '0.06'));
}

// --- Pestañas ---
function switchTab(tab) {
  const tabCalc = document.getElementById('tab-calc');
  const tabInfo = document.getElementById('tab-info');
  const infoPanel = document.getElementById('info-panel');
  const mainGrid = document.querySelector('.main-grid');

  if (tab === 'info') {
    tabCalc.classList.remove('active');
    tabInfo.classList.add('active');
    mainGrid.style.display = 'none';
    infoPanel.style.display = 'block';
    // Ocultar resultados si están visibles
    const results = document.getElementById('results');
    if (results) results.style.display = 'none';
  } else {
    tabInfo.classList.remove('active');
    tabCalc.classList.add('active');
    infoPanel.style.display = 'none';
    mainGrid.style.display = 'grid';
    // Re-show results if they had content
    const results = document.getElementById('results');
    if (results && results.querySelector('#diag-primary').textContent !== '—') {
      results.style.display = 'block';
    }
  }
}

// --- Inicializar ---
redrawAll();