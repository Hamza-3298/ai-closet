export interface WeatherSnapshot {
  city: string;
  latitude: number;
  longitude: number;
  temperatureC: number;
  apparentTemperatureC: number;
  highC: number;
  lowC: number;
  precipitationChance: number;
  weatherCode: number;
  conditionLabel: string;
  seasonHint: "Winter" | "Spring/Fall" | "Summer";
  layerAdvice: string;
  fetchedAt: string;
}

export interface CityLocation {
  name: string;
  country?: string;
  latitude: number;
  longitude: number;
}

export const PRESET_CITIES: CityLocation[] = [
  { name: "New York", country: "US", latitude: 40.7128, longitude: -74.006 },
  { name: "London", country: "UK", latitude: 51.5074, longitude: -0.1278 },
  { name: "Paris", country: "FR", latitude: 48.8566, longitude: 2.3522 },
  { name: "Tokyo", country: "JP", latitude: 35.6762, longitude: 139.6503 },
  { name: "Dubai", country: "AE", latitude: 25.2048, longitude: 55.2708 },
  { name: "Los Angeles", country: "US", latitude: 34.0522, longitude: -118.2437 },
];

export function describeWmoWeatherCode(code: number): string {
  if (code === 0) return "Clear Sky";
  if (code <= 3) return "Partly Cloudy";
  if (code <= 48) return "Foggy";
  if (code <= 57) return "Light Drizzle";
  if (code <= 67) return "Rainy";
  if (code <= 77) return "Snowy";
  if (code <= 82) return "Rain Showers";
  if (code <= 99) return "Thunderstorms";
  return "Mild";
}

export function mapWeatherToGuidance(
  temperatureC: number,
  weatherCode: number,
  precipitationChance: number
): {
  conditionLabel: string;
  seasonHint: "Winter" | "Spring/Fall" | "Summer";
  layerAdvice: string;
} {
  const conditionLabel = describeWmoWeatherCode(weatherCode);
  const isWet = precipitationChance >= 45 || (weatherCode >= 51 && weatherCode <= 82);

  if (temperatureC < 12) {
    return {
      conditionLabel,
      seasonHint: "Winter",
      layerAdvice: isWet
        ? "Cold and damp: layer a warm knit with a weather-resistant jacket and closed boots."
        : "Chilly air: anchor with a structured coat or heavy knitwear over a crisp base.",
    };
  }
  if (temperatureC <= 22) {
    return {
      conditionLabel,
      seasonHint: "Spring/Fall",
      layerAdvice: isWet
        ? "Mild with a chance of rain: bring an overshirt or light jacket and sturdy footwear."
        : "Ideal layering weather: pair breathable cotton tops with a light jacket or overshirt.",
    };
  }
  return {
    conditionLabel,
    seasonHint: "Summer",
    layerAdvice: isWet
      ? "Warm with showers: keep fabrics lightweight and opt for easy-clean sneakers."
      : "Warm day: stick to breathable tees, relaxed trousers or shorts, and low-profile sneakers.",
  };
}

export async function searchCities(query: string): Promise<CityLocation[]> {
  const trimmed = query.trim();
  if (!trimmed) return PRESET_CITIES;
  try {
    const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
      trimmed
    )}&count=5&language=en&format=json`;
    const res = await fetch(url);
    if (!res.ok) return [];
    const data = (await res.json()) as {
      results?: Array<{ name: string; country?: string; latitude: number; longitude: number }>;
    };
    if (!Array.isArray(data.results)) return [];
    return data.results.map((r) => ({
      name: r.name,
      country: r.country,
      latitude: r.latitude,
      longitude: r.longitude,
    }));
  } catch {
    return [];
  }
}

export async function fetchLiveWeather(
  location: CityLocation = PRESET_CITIES[0]
): Promise<WeatherSnapshot | null> {
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${location.latitude}&longitude=${location.longitude}` +
      `&current=temperature_2m,apparent_temperature,weather_code` +
      `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      current?: {
        temperature_2m?: number;
        apparent_temperature?: number;
        weather_code?: number;
      };
      daily?: {
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: number[];
      };
    };

    const temp = Math.round(data.current?.temperature_2m ?? 18);
    const apparent = Math.round(data.current?.apparent_temperature ?? temp);
    const code = data.current?.weather_code ?? 1;
    const high = Math.round(data.daily?.temperature_2m_max?.[0] ?? temp + 3);
    const low = Math.round(data.daily?.temperature_2m_min?.[0] ?? temp - 3);
    const precip = Math.round(data.daily?.precipitation_probability_max?.[0] ?? 10);

    const guidance = mapWeatherToGuidance(temp, code, precip);
    return {
      city: location.country ? `${location.name}, ${location.country}` : location.name,
      latitude: location.latitude,
      longitude: location.longitude,
      temperatureC: temp,
      apparentTemperatureC: apparent,
      highC: high,
      lowC: low,
      precipitationChance: precip,
      weatherCode: code,
      ...guidance,
      fetchedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
