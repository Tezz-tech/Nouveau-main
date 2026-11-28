import { useEffect, useRef } from 'react';
import { createChart, AreaSeries, ColorType, LineStyle } from 'lightweight-charts';
import { useChartColors } from './useChartColors.js';

/**
 * Area chart over `[{t, v}]` (t in unix seconds) using TradingView lightweight-charts.
 * `variant="equity"` is gold; `variant="drawdown"` is red and hangs below zero.
 * Loaded lazily by pages (it is the heaviest dependency), and recoloured when the theme changes.
 */
export default function TimeSeriesChart({
  data,
  variant = 'equity',
  height = 320,
  valueSuffix = '',
  label,
}) {
  const el = useRef(null);
  const colors = useChartColors();

  useEffect(() => {
    const isDd = variant === 'drawdown';
    const chart = createChart(el.current, {
      autoSize: true,
      height,
      layout: {
        background: { type: ColorType.Solid, color: 'transparent' },
        textColor: colors.text,
        fontFamily: 'Inter Variable, system-ui, sans-serif',
        attributionLogo: false,
      },
      grid: {
        vertLines: { visible: false },
        horzLines: { color: colors.grid, style: LineStyle.Dotted },
      },
      rightPriceScale: { borderVisible: false },
      timeScale: { borderVisible: false, fixLeftEdge: true, fixRightEdge: true },
      crosshair: { horzLine: { visible: false, labelVisible: false } },
      handleScroll: false,
      handleScale: false,
    });
    const series = chart.addSeries(AreaSeries, {
      lineColor: isDd ? colors.loss : colors.gold,
      topColor: isDd ? colors.lossClear : colors.goldFade,
      bottomColor: isDd ? colors.lossFade : colors.goldClear,
      lineWidth: 2,
      priceLineVisible: false,
      lastValueVisible: !isDd,
      priceFormat: {
        type: 'custom',
        formatter: (p) => `${p.toFixed(isDd ? 1 : 0)}${valueSuffix}`,
        minMove: 0.01,
      },
    });
    series.setData(data.map((p) => ({ time: p.t, value: p.v })));
    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [data, variant, height, valueSuffix, colors]);

  return <div ref={el} style={{ height }} role="img" aria-label={label} />;
}
