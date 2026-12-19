import { useEffect, useState } from 'react';
import type { DailyQuote, LocalWeather } from './types';

export default function DailyInfo() {
  const [quote, setQuote] = useState<DailyQuote | null>(null);
  const [weather, setWeather] = useState<LocalWeather | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let mounted = true;
    async function load() {
      try {
        const [nextQuote, nextWeather] = await Promise.all([
          window.reminder.getDailyQuote(),
          window.reminder.getWeather(),
        ]);
        if (!mounted) return;
        setQuote(nextQuote);
        setWeather(nextWeather);
      } catch {
        // Keep the previous quote/weather on a failed refresh.
      } finally {
        if (mounted) setLoaded(true);
      }
    }
    void load();
    const timer = setInterval(() => void load(), 15 * 60 * 1000);
    return () => {
      mounted = false;
      clearInterval(timer);
    };
  }, []);

  return (
    <div className="daily-info" aria-label="每日名言与本地天气">
      <p className="daily-quote">
        <span className="daily-info-label">每日名言</span>
        {quote ? (
          <>
            {quote.text}
            {quote.source ? <span className="daily-quote-source"> — {quote.source}</span> : null}
          </>
        ) : loaded ? (
          '今天暂时没有取到，稍后再试。'
        ) : (
          '正在获取…'
        )}
      </p>
      <p className="daily-weather">
        <span className="daily-info-label">本地天气</span>
        {weather ? (
          <>
            {weather.city ? `${weather.city} · ` : ''}
            {weather.condition} {Math.round(weather.temperatureC)}°C（{Math.round(weather.lowC)}–{Math.round(weather.highC)}°C）
            · 降水 {Math.round(weather.precipitationProbability)}% · {weather.tip}
          </>
        ) : loaded ? (
          '暂时没有取到，稍后再试。'
        ) : (
          '正在获取…'
        )}
      </p>
    </div>
  );
}
