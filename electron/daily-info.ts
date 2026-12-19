import fs from 'node:fs';
import path from 'node:path';
import { localDateKey } from './engine';

export interface DailyQuote {
  dateKey: string;
  text: string;
  source: string;
}

export interface LocalWeather {
  city: string;
  temperatureC: number;
  weatherCode: number;
  condition: string;
  highC: number;
  lowC: number;
  precipitationProbability: number;
  tip: string;
  fetchedAt: string;
}

const WEATHER_REFRESH_MS = 30 * 60 * 1000;
const QUOTE_URL = 'https://v1.hitokoto.cn/?c=d&encode=json';
const IP_URL = 'https://ipwho.is/';

async function fetchJson(url: string, timeoutMs = 10000): Promise<any> {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: { accept: 'application/json', 'user-agent': 'reminder-tool/1.0' },
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

function weatherCondition(code: number): string {
  if (code === 0) return '晴';
  if (code === 1) return '晴间多云';
  if (code === 2) return '多云';
  if (code === 3) return '阴';
  if (code === 45 || code === 48) return '有雾';
  if ([51, 53, 55].includes(code)) return '毛毛雨';
  if ([56, 57].includes(code)) return '冻毛毛雨';
  if (code === 61) return '小雨';
  if (code === 63) return '中雨';
  if (code === 65) return '大雨';
  if (code === 66 || code === 67) return '冻雨';
  if (code === 71) return '小雪';
  if (code === 73) return '中雪';
  if (code === 75) return '大雪';
  if (code === 77) return '雪粒';
  if ([80, 81, 82].includes(code)) return '阵雨';
  if (code === 85 || code === 86) return '阵雪';
  if ([95, 96, 99].includes(code)) return '雷阵雨';
  return '天气多变';
}

function weatherTip(code: number, precipitationProbability: number, highC: number, lowC: number): string {
  const rainyCode = [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(code);
  const snowyCode = [71, 73, 75, 77, 85, 86].includes(code);
  if (snowyCode) return '有雪，注意保暖和路滑。';
  if ([95, 96, 99].includes(code)) return '有雷阵雨，尽量减少户外停留。';
  if (rainyCode || precipitationProbability >= 50) return '可能有雨，出门记得带伞。';
  if (highC >= 32) return '天气偏热，注意防暑补水。';
  if (lowC <= 5) return '天气偏冷，记得添衣。';
  if (code === 45 || code === 48) return '有雾，出行注意安全。';
  return '出门留意天气变化。';
}

export class DailyInfoService {
  private quote: DailyQuote | null = null;
  private quoteLoading: Promise<DailyQuote> | null = null;
  private weather: LocalWeather | null = null;
  private weatherFetchedAt = 0;
  private weatherLoading: Promise<LocalWeather | null> | null = null;

  constructor(
    private readonly quoteCacheFile: string,
    private readonly log: (message: string) => void,
  ) {
    this.quote = this.loadQuoteCache();
  }

  async getQuote(): Promise<DailyQuote> {
    const dateKey = localDateKey(new Date());
    if (this.quote?.dateKey === dateKey) return this.quote;
    if (this.quoteLoading) return this.quoteLoading;
    this.quoteLoading = this.fetchQuote(dateKey).finally(() => {
      this.quoteLoading = null;
    });
    return this.quoteLoading;
  }

  async getWeather(): Promise<LocalWeather | null> {
    if (this.weather && Date.now() - this.weatherFetchedAt < WEATHER_REFRESH_MS) return this.weather;
    if (this.weatherLoading) return this.weatherLoading;
    this.weatherLoading = this.fetchWeather().finally(() => {
      this.weatherLoading = null;
    });
    return this.weatherLoading;
  }

  private loadQuoteCache(): DailyQuote | null {
    try {
      if (!fs.existsSync(this.quoteCacheFile)) return null;
      const raw = JSON.parse(fs.readFileSync(this.quoteCacheFile, 'utf8')) as Partial<DailyQuote>;
      if (typeof raw.dateKey !== 'string' || typeof raw.text !== 'string') return null;
      return { dateKey: raw.dateKey, text: raw.text, source: typeof raw.source === 'string' ? raw.source : '' };
    } catch {
      return null;
    }
  }

  private saveQuoteCache(quote: DailyQuote): void {
    try {
      fs.mkdirSync(path.dirname(this.quoteCacheFile), { recursive: true });
      fs.writeFileSync(this.quoteCacheFile, JSON.stringify(quote, null, 2), 'utf8');
    } catch (error) {
      this.log(`daily quote cache write failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async fetchQuote(dateKey: string): Promise<DailyQuote> {
    try {
      const data = await fetchJson(`${QUOTE_URL}&_=${Date.now()}`);
      const text = typeof data?.hitokoto === 'string' ? data.hitokoto.trim() : '';
      if (!text) throw new Error('empty quote');
      const work = typeof data?.from === 'string' ? data.from.trim() : '';
      const author = typeof data?.from_who === 'string' ? data.from_who.trim() : '';
      const source = [author, work ? `《${work}》` : ''].filter(Boolean).join(' ');
      const quote: DailyQuote = { dateKey, text, source };
      this.quote = quote;
      this.saveQuoteCache(quote);
      this.log(`daily quote fetched date=${dateKey}`);
      return quote;
    } catch (error) {
      this.log(`daily quote fetch failed: ${error instanceof Error ? error.message : String(error)}`);
      return this.quote ?? { dateKey, text: '今日名言暂时没取到，稍后再来看看。', source: '' };
    }
  }

  private async fetchWeather(): Promise<LocalWeather | null> {
    try {
      const ip = await fetchJson(IP_URL);
      const latitude = Number(ip?.latitude);
      const longitude = Number(ip?.longitude);
      if (!ip?.success || !Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        throw new Error('ip location unavailable');
      }
      const weatherUrl =
        `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}` +
        '&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
        '&timezone=auto&forecast_days=1';
      const cityUrl =
        `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=zh`;
      const [forecast, cityInfo] = await Promise.all([
        fetchJson(weatherUrl),
        fetchJson(cityUrl, 8000).catch(() => null),
      ]);
      const temperatureC = Number(forecast?.current?.temperature_2m);
      const weatherCode = Number(forecast?.current?.weather_code);
      const highC = Number(forecast?.daily?.temperature_2m_max?.[0]);
      const lowC = Number(forecast?.daily?.temperature_2m_min?.[0]);
      const precipitationProbability = Number(forecast?.daily?.precipitation_probability_max?.[0] ?? 0);
      if (![temperatureC, weatherCode, highC, lowC].every(Number.isFinite)) {
        throw new Error('invalid weather data');
      }
      const city =
        (typeof cityInfo?.city === 'string' && cityInfo.city.trim()) ||
        (typeof cityInfo?.locality === 'string' && cityInfo.locality.trim()) ||
        (typeof ip.city === 'string' && ip.city.trim()) ||
        '';
      const weather: LocalWeather = {
        city,
        temperatureC,
        weatherCode,
        condition: weatherCondition(weatherCode),
        highC,
        lowC,
        precipitationProbability: Number.isFinite(precipitationProbability) ? precipitationProbability : 0,
        tip: weatherTip(weatherCode, precipitationProbability, highC, lowC),
        fetchedAt: new Date().toISOString(),
      };
      this.weather = weather;
      this.weatherFetchedAt = Date.now();
      this.log(
        `local weather fetched city=${city || '-'} temp=${temperatureC} code=${weatherCode} high=${highC} low=${lowC} precip=${weather.precipitationProbability}`,
      );
      return weather;
    } catch (error) {
      this.log(`local weather fetch failed: ${error instanceof Error ? error.message : String(error)}`);
      return this.weather;
    }
  }
}
