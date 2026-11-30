import { useEffect, useRef } from 'react';
import { createChart, CandlestickSeries, ColorType, LineStyle } from 'lightweight-charts';
import { useChartColors } from './useChartColors.js';

/**
 * Candles with the prediction's levels drawn across them: the entry zone, the stop loss and each
 * take profit, using price lines. Lazy-loaded by pages because the chart library is large.
 * @param {{candles: {t:number,open:number,high:number,low:number,close:number}[], prediction: object, height?: number}} props
 */
export default function PredictionChart({ candles, prediction: p, height = 320 }) {
  const el = useRef(null);
  const colors = useChartColors();

  useEffect(() => {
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
      timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
      handleScroll: false,
      handleScale: false,
    });
    const series = chart.addSeries(CandlestickSeries, {
      upColor: colors.profit,
      downColor: colors.loss,
      borderVisible: false,
      wickUpColor: colors.profit,
      wickDownColor: colors.loss,
      priceLineVisible: false,
    });
    series.setData(
      candles.map((c) => ({ time: c.t, open: c.open, high: c.high, low: c.low, close: c.close })),
    );

    const line = (price, title, color, style = LineStyle.Dashed, width = 1) =>
      series.createPriceLine({
        price,
        title,
        color,
        lineWidth: width,
        lineStyle: style,
        axisLabelVisible: true,
      });
    line(p.entryZone.from, 'Entry', colors.gold, LineStyle.Solid, 1);
    if (p.entryZone.to !== p.entryZone.from)
      line(p.entryZone.to, 'Entry', colors.gold, LineStyle.Solid, 1);
    line(p.stopLoss, 'Stop loss', colors.loss, LineStyle.Dashed, 2);
    p.takeProfits.forEach((tp, i) => line(tp, `TP${i + 1}`, colors.profit, LineStyle.Dashed, 1));
    for (const a of p.chartAnnotations ?? []) line(a.price, a.label, colors.text, LineStyle.Dotted);

    chart.timeScale().fitContent();
    return () => chart.remove();
  }, [candles, p, height, colors]);

  return (
    <div
      ref={el}
      style={{ height }}
      role="img"
      aria-label={`${p.symbol} chart with the entry zone, stop loss and ${p.takeProfits.length} take profit levels drawn on it`}
    />
  );
}
