import {escape} from './common.mjs';

// Browser proof only. The native PowerPoint and Google writers own the final chart.
// The studio sends this function to the browser as text, so everything it needs is inside it.
export function chartRenderer(escape) {
  // How a chart's numbers are written, derived from its data: thousands separators and only the decimals the values
  // need, at most two. A value that two decimals would print as zero gets the decimals that show it.
  function formats(e) {
    const all = e.series.flatMap(s=>s.values), sizes = all.filter(v=>v).map(Math.abs);
    const smallest = Math.min(...sizes), most = smallest < .005 ? Math.min(6, Math.ceil(-Math.log10(smallest))) : 2;
    const plain = (v,d) => Math.abs(Number(v.toFixed(d)) - v) <= Math.abs(v) * 1e-9;
    // In the thousands and above, a decimal only makes labels long enough to run into each other. A chart that also has small values keeps theirs.
    const large = smallest >= 1000;
    let decimals = 0;
    while (!large && decimals < most && !all.every(v=>plain(v,decimals))) decimals++;
    const code = d => '#,##0' + (d ? '.' + '0'.repeat(d) : '');
    // The editor picks the axis steps. Small ones may be fractions, which General writes as they are. Large ones are whole numbers.
    const high = Math.max(0,...sizes), span = Math.max(...all) - Math.min(...all);
    const steps = e.chartType === 'line' && span < 10 ? Math.max(1,decimals) : 0;
    // Whole percents mislead when a slice reads 0% or 100% and is not, or when only tenths add up to 100.
    const total = e.series[0].values.reduce((sum,v)=>sum+v/high,0), shares = e.series[0].values.map(v=>v/high/total*100);
    const adds = d => Math.abs(shares.reduce((sum,v)=>sum+Number(v.toFixed(d)),0) - 100) < 1e-6;
    const tenths = e.chartType === 'pie' && (shares.some(v=>v && v<.5 || v<100 && v>=99.5) || !adds(0) && adds(1));
    return {decimals, value:code(decimals), axis:high >= 1000 ? code(steps) : 'General', percent:tenths ? '0.0%' : '0%', shares};
  }
  const round = value => Math.round(value * 100) / 100;
  const shorten = (value, limit) => {
    const text = String(value);
    return escape(text.length > limit ? text.slice(0, Math.max(1,limit-1)) + '…' : text);
  };
  const written = (v,d) => v.toLocaleString('en-US', {minimumFractionDigits:d, maximumFractionDigits:d});
  function chartPreview(e, palette, ink) {
    const {series, chartType:kind, units, title} = e;
    const {labels,values} = series[0];
    const description = series.map(row => escape(row.name) + ': ' + row.values.map((v,i)=>escape(row.labels[i]) + ' ' + v).join(', ')).join(' · ');
    // Never misalign points from different category sets. Large legacy charts retain the data view.
    if (series.length > 6 || labels.length > (kind === 'pie' ? 8 : 24) ||
        series.some(s => s.labels.length !== labels.length || s.labels.some((v,i)=>v!==labels[i]))) {
      return '<strong>' + escape(title || kind + ' chart') + '</strong><p>' + description + '</p>';
    }
    const format = formats(e), number = v => written(v,format.decimals);
    const W = 800, H = Math.max(220, Math.min(650, W * e.height / e.width));
    const color = i => palette[i % palette.length];
    const heading = (title || (series.length === 1 ? series[0].name : '')) + (units ? ' (' + units + ')' : '');
    const parts = [`<svg width="100%" height="100%" viewBox="0 0 ${W} ${H}" fill="${ink}" font-size="15" role="img"><title>${escape(heading)}</title><desc>${description}</desc>`];
    if (heading) parts.push(`<text x="8" y="22" font-weight="bold" font-size="18">${shorten(heading,70)}</text>`);
    const swatch = (i,x,y,label,limit) => parts.push(`<rect x="${x}" y="${y-12}" width="13" height="13" fill="${color(i)}"/><text x="${x+21}" y="${y}">${shorten(label,limit)}</text>`);
    if (kind === 'pie') {
      const radius = Math.min((H-54)/2, 180), cx = 208, cy = (H+30)/2;
      const maximum = Math.max(...values), total = values.reduce((sum,v)=>sum+v/maximum,0);
      let offset = 0;
      values.forEach((v,i)=>{
        const share = (v/maximum) / total;
        // A normalized circumference also handles a single non-zero slice.
        if (v) parts.push(`<circle cx="${cx}" cy="${cy}" r="${radius/2}" fill="none" stroke="${color(i)}" stroke-width="${radius}" pathLength="1" stroke-dasharray="${share} 1" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})"><title>${escape(labels[i])} · ${v}</title></circle>`);
        offset += share;
        const y = cy + (i-(values.length-1)/2) * Math.min(32,(H-48)/values.length) + 5;
        swatch(i,428,y,labels[i],26);
        parts.push(`<text x="785" y="${y}" text-anchor="end">${written(format.shares[i], format.percent === '0%' ? 0 : 1)}%</text>`);
      });
    } else {
      const top = heading ? 48 : 24, bottom = H - (series.length > 1 ? 66 : 38);
      const all = series.flatMap(s=>s.values);
      const high = Math.max(0,...all), low = Math.min(0,...all);
      const magnitude = Math.max(high,-low) || 1;
      const min = low / magnitude, max = high || low ? high / magnitude : 1;
      const y = value => round(top + (bottom-top)*(max-value/magnitude)/(max-min));
      const zero = y(0);
      const ticks = new Set([high || (low ? 0 : 1),0,low]);
      if (!low && high) ticks.add(high/2);
      if (!high && low) ticks.add(low/2);
      // Half of the highest value may need one more decimal than the data.
      const tick = v => v.toLocaleString('en-US', {maximumFractionDigits:format.decimals+1});
      const left = Math.max(82, 18 + 8.5*Math.max(...[...ticks].map(v=>tick(v).length)));
      const step = (788-left) / labels.length;
      const x = i => round(left + (i + .5)*step);
      for (const v of ticks) {
        if (v && Math.abs(y(v)-zero) < 17) continue;
        parts.push(`<path d="M${left} ${y(v)}H788" stroke="${ink}" opacity="${v ? .16 : .55}"/><text x="${left-10}" y="${y(v)+5}" text-anchor="end">${tick(v)}</text>`);
      }
      const stride = Math.ceil(60/step);
      labels.forEach((label,i)=>{
        if (i%stride === 0) parts.push(`<text x="${x(i)}" y="${bottom+23}" text-anchor="middle">${shorten(label,Math.floor(step*stride/9))}</text>`);
      });
      series.forEach((s,j)=>{
        if (series.length > 1) {
          const space = W / series.length;
          swatch(j, 10 + j*space, H-9, s.name, Math.floor((space-30)/9));
        }
        if (kind === 'line') parts.push(`<polyline fill="none" stroke="${color(j)}" stroke-width="3" points="${s.values.map((v,i)=>x(i)+','+y(v)).join(' ')}"/>`);
        const width = Math.min(110, .72*step/series.length);
        s.values.forEach((v,i)=>{
          const tip = '<title>' + escape(s.name) + ' · ' + escape(labels[i]) + ' · ' + v + '</title>';
          if (kind === 'line') parts.push(`<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="${color(j)}">${tip}</circle>`);
          else parts.push(`<rect x="${round(x(i)+(j-series.length/2)*width)}" y="${Math.min(zero,y(v))}" width="${round(width*.96)}" height="${round(Math.abs(y(v)-zero))}" fill="${color(j)}">${tip}</rect>`);
          if (series.length === 1 && step >= Math.max(80, 9.5*number(v).length)) parts.push(`<text x="${x(i)}" y="${y(v)+(v<0?17:-8)}" text-anchor="middle" font-weight="bold">${number(v)}</text>`);
        });
      });
    }
    return parts.join('') + '</svg>';
  }
  return Object.assign(chartPreview, {formats});
}
export const chartPreview = chartRenderer(escape);
// The same formats, as the number format codes the native writers put in a chart.
export const chartFormats = chartPreview.formats;
